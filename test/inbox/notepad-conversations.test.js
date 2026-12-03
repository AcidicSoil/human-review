import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stopOwnedTestServer } from "../../scripts/test-support/owned-server.mjs";
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "hr-conversations-"));
process.env.HUMAN_REVIEW_STATE_DIR = temp;
process.on("exit", () => fs.rmSync(temp, { recursive: true, force: true }));
const { NotepadStore } = await import("../../src/notepad/store.js");
const { AdmissionQueue } = await import("../../src/notepad/admission/queue.js");
const { ConversationInbox } = await import("../../src/notepad/conversations.js");
const scope = "/test/conversations";
const proposal = {
  requestId: "first", agent: "Codex", title: "Reader design",
  text: "Requested: choose a reader. Remaining: design approval. Next: select. Evidence: prototypes.",
  questions: [{ id: "reader", prompt: "Which reader?", options: [{ id: "feed", label: "Feed" }, { id: "index", label: "Index" }] }],
};
const review = { verdict: "uncertain", confidence: 0.5, summary: "Confirm intent" };
const create = () => { const queue = new AdmissionQueue(new NotepadStore()); return { queue, inbox: new ConversationInbox(queue) }; };
function approve(queue, item) { queue.recordReview(item.id, item.revision, review); return queue.decide(item.id, item.revision, "approve"); }

test("approved thread stays separate from notes; answer atomically delivers existing handoff", () => {
  let { queue, inbox } = create();
  const item = inbox.submit(scope, proposal);
  assert.equal(inbox.submit(scope, proposal).id, item.id);
  assert.equal(inbox.list().length, 0);
  approve(queue, item);
  assert.equal(queue.store.list(scope).length, 0);
  ({ queue, inbox } = create());
  const thread = inbox.list()[0];
  assert.equal(thread.group, "waiting");
  assert.equal(thread.openQuestions.length, 1);
  const action = { operationId: "answer-first", action: "answer", messageId: item.id, questionId: "reader", choices: ["index"], note: "Use compact layout" };
  assert.throws(() => inbox.act(thread.id, { ...action, choices: ["invalid"] }), /choice/i);
  const result = inbox.act(thread.id, action);
  assert.equal(inbox.act(thread.id, action).handoff.id, result.handoff.id);
  assert.equal(queue.store.inbox(scope).length, 1);
  assert.match(result.handoff.notes[0].text, /Use compact layout/);
  assert.equal(inbox.list()[0].openQuestions.length, 0);
  inbox.act(thread.id, { action: "read", messageIds: [item.id] });
  assert.equal(inbox.list()[0].group, "quiet");
  assert.equal(create().inbox.list()[0].group, "quiet");
});
test("re-ask reuses handoff; approved replacement closes only referenced question", () => {
  const { queue, inbox } = create();
  const owner = "/test/reask";
  const first = inbox.submit(owner, { ...proposal, requestId: "reask-first" });
  approve(queue, first);
  const thread = inbox.list().find(row => row.id === first.id);
  const reask = { action: "reask", operationId: "reask", messageId: first.id, questionId: "reader" };
  assert.match(inbox.act(thread.id, reask).handoff.notes[0].text, /Re-ask/);
  const replacement = inbox.submit(owner, { ...proposal, requestId: "replacement", threadId: first.id,
    questions: [{ id: "reader-v2", prompt: "Choose reader again", options: proposal.questions[0].options, replaces: { messageId: first.id, questionId: "reader" } }] });
  assert.equal(inbox.list().find(row => row.id === first.id).openQuestions[0].questionId, "reader");
  approve(queue, replacement);
  assert.equal(inbox.list().find(row => row.id === first.id).openQuestions[0].questionId, "reader-v2");
  assert.throws(() => inbox.act(thread.id, { ...reask, operationId: "stale" }), /open/i);
  assert.throws(() => inbox.submit("/other", { ...proposal, threadId: first.id }), /thread/i);
});

test("HTTP/CLI thread admission, scoped attachments and live handoff", async t => {
  const { start } = await import("../../src/server.js");
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const exec = promisify(execFile);
  const server = await start(0, { reviewRunner: async () => ({ ...review, checks: { intent:"unknown", unfinished:"pass", actionable:"pass", unique:"pass" } }) });
  t.after(async () => { server.dispose(); await stopOwnedTestServer(temp); });
  const owner = path.join(temp, "http-project");
  fs.mkdirSync(owner);
  const base = "http://127.0.0.1:" + server.port;
  const query = "?scope=" + encodeURIComponent(owner);
  async function call(method, route, body, human = true) {
    const response = await fetch(base + route, {method, headers: {
      "x-human-review-token": server.token, ...(human ? {"x-human-review-decision":server.humanToken}:{}),
      ...(body ? {"content-type":"application/json"}:{}) }, ...(body ? {body:JSON.stringify(body)}:{})});
    return {status:response.status,body:await response.json()};
  }
  const file = path.join(owner, "prototype.md");fs.writeFileSync(file,"# Reader prototype");
  const artifact = (await call("POST","/api/notepad/artifacts",{owner,file})).body.artifact;
  assert.ok(artifact.id);
  const message = {...proposal,requestId:"http",attachments:[artifact.id]};
  const invalid = await call("POST","/api/notepad/conversations?scope=/other",message,false);
  assert.equal(invalid.status,400);
  const payload=path.join(owner,"message.json");fs.writeFileSync(payload,JSON.stringify(message));
  const submitted=JSON.parse((await exec(process.execPath,["src/cli.js","notes","message",payload,"--scope",owner],{signal:t.signal,timeout:15000})).stdout);
  assert.deepEqual((await call("GET","/api/notepad/conversations"+query)).body.threads,[]);
  const endpoint="/api/notepad/admission/"+submitted.id+"/decision";
  for(let i=0;i<50;i++){
    const item=(await call("GET","/api/notepad/admission")).body.submissions.find(x=>x.id===submitted.id);
    if(item.state==="awaiting-human")break;
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.equal((await call("POST",endpoint,{revision:1,action:"approve"},false)).status,403);
  assert.equal((await call("POST",endpoint,{revision:1,action:"approve"})).status,200);
  const thread=JSON.parse((await exec(process.execPath,["src/cli.js","notes","conversations","--scope",owner],{signal:t.signal,timeout:15000})).stdout)[0];
  assert.equal(thread.artifacts[0].name,"prototype.md");
  assert.equal((await call("GET","/api/notepad/artifacts/"+artifact.id)).body.artifact.id,artifact.id);
  const action={action:"answer",operationId:"http-answer",messageId:submitted.id,questionId:"reader",choices:["feed"]};
  const route="/api/notepad/conversations/"+thread.id+"/action";
  assert.equal((await call("POST",route,action,false)).status,403);
  const poll=call("GET","/api/notepad/poll"+query+"&timeout=3000",undefined,false);
  await new Promise(resolve=>setTimeout(resolve,30));
  const response=await call("POST",route,action);
  assert.equal(response.status,200,JSON.stringify(response.body));
  assert.equal((await poll).body.handoff.id,response.body.handoff.id);
  assert.equal((await call("GET","/api/notepad/conversations"+query)).body.threads[0].openQuestions.length,0);
  assert.deepEqual((await call("GET","/api/notepad"+query)).body.notes,[]);
});

test("structured regeneration preserves message identity and original request retry", () => {
  const {queue,inbox}=create();
  const owner="/test/regenerated-message";
  const first=inbox.submit(owner,{...proposal,requestId:"regenerate"});
  queue.recordReview(first.id,1,review);
  queue.decide(first.id,1,"regenerate","Clarify options");
  assert.match(queue.store.inbox(owner)[0].notes[0].text,/notes revise-message/);
  const revised={...proposal,requestId:"regenerate",text:"Requested: original reader design. Remaining: approval. Next: choose. Evidence: clarified options."};
  assert.throws(()=>queue.revise(first.id,1,{...revised,agent:"Other"},owner),/identity/);
  const item=queue.revise(first.id,1,revised,owner);
  assert.equal(item.revision,2);
  assert.equal(inbox.submit(owner,{...proposal,requestId:"regenerate"}).revision,2);
  assert.deepEqual(inbox.list(owner),[]);
  approve(queue,item);
  const thread=inbox.list(owner)[0];
  assert.equal(thread.id,first.id);
  assert.throws(()=>queue.store.deleteScope(owner),/conversations/);
  inbox.act(thread.id,{action:"skip",operationId:"skip",messageId:item.id,questionId:"reader",note:"Not necessary"});
  assert.equal(inbox.list(owner)[0].openQuestions.length,0);
  assert.equal(queue.store.inbox(owner).length,2);
});
