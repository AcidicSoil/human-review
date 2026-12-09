import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hr-admission-"));
process.env.HUMAN_REVIEW_STATE_DIR = tmp;
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
const { NotepadStore } = await import("../../src/notepad/store.js");
const { AdmissionQueue, routeVerdict } = await import("../../src/notepad/admission/queue.js");

const scope = "/project/admission";
const note = "Fix parser\nRequested: parser fix\nRemaining: regression\nNext: repair\nEvidence: failing test";
test("pending proposals never enter notes; approval is durable and idempotent", () => {
  let store = new NotepadStore();
  let queue = new AdmissionQueue(store);
  const item = queue.submit(scope, { text: note });
  assert.equal(queue.submit(scope, { text: note }).id, item.id);
  assert.deepEqual(store.list(scope), []);
  store = new NotepadStore();
  queue = new AdmissionQueue(store);
  queue.recordReview(item.id, 1, { verdict: "uncertain", confidence: 0.6, summary: "Missing evidence" });
  const published = queue.decide(item.id, 1, "approve");
  assert.equal(published.state, "published");
  assert.equal(queue.decide(item.id, 1, "approve").noteId, published.noteId);
  assert.equal(new NotepadStore().list(scope).length, 1);
  assert.equal(queue.submit(scope, { text: note }).state, "published");
});
test("decline and revision do not publish; stale approvals fail", () => {
  const store = new NotepadStore();
  const queue = new AdmissionQueue(store);
  const item = queue.submit(scope, { text: "Internal acceptance step" });
  queue.recordReview(item.id, 1, { verdict: "reject", confidence: 0.7, summary: "Routine check" });
  queue.decide(item.id, 1, "regenerate", "Consolidate");
  queue.revise(item.id, 1, "Clarify the requested outcome", scope);
  assert.throws(() => queue.decide(item.id, 1, "approve"), /revision/i);
  queue.recordReview(item.id, 2, { verdict: "reject", confidence: 0.9, summary: "Not eligible" });
  queue.decide(item.id, 2, "decline");
  assert.equal(store.list(scope).length, 1);
});
test("automatic decisions require explicit settings and all criteria", () => {
  const pass = { verdict: "approve", confidence: 0.99, checks: { intent: "pass", unfinished: "pass", actionable: "pass", unique: "pass" }, summary: "Eligible" };
  const settings = { automatic: false, approveThreshold: 0.9, rejectThreshold: 0.95 };
  assert.equal(routeVerdict(pass, settings), "awaiting-human");
  assert.equal(routeVerdict(pass, { ...settings, automatic: true }), "approve");
  assert.equal(routeVerdict({ ...pass, checks: { ...pass.checks, unique: "unknown" } }, { ...settings, automatic: true }), "awaiting-human");
  assert.equal(routeVerdict({ ...pass, verdict: "reject", confidence: 0.8 }, { ...settings, automatic: true }), "awaiting-human");
});

test("report and edit proposals publish to their intended destinations only after approval", () => {
  const store = new NotepadStore();
  const queue = new AdmissionQueue(store);
  const destination = path.join(tmp, "tool");
  fs.mkdirSync(destination, { recursive: true });
  const source = store.add(scope, "User requested repair", "user");
  const report = queue.submitReport(scope, { noteId: source.id, destination, expected: "Works", actual: "Fails", steps: "Reproduce" });
  assert.deepEqual(store.listReports(destination), []);
  queue.recordReview(report.id, 1, { verdict: "uncertain", confidence: 0.4, summary: "Confirm owner" });
  const published = queue.decide(report.id, 1, "approve");
  assert.equal(store.listReports(destination)[0].id, published.noteId);
  assert.equal(store.list(scope).find(n => n.id === source.id).reportedTo[0].noteId, published.noteId);
  const edit = queue.submitEdit(scope, source.id, "Updated user obligation");
  assert.equal(store.list(scope).find(n => n.id === source.id).text, source.text);
  queue.recordReview(edit.id, 1, { verdict: "uncertain", confidence: 0.5, summary: "Confirm edit" });
  queue.decide(edit.id, 1, "approve");
  assert.equal(store.list(scope).find(n => n.id === source.id).text, "Updated user obligation");
  assert.equal(new NotepadStore().listReports(destination).length, 1);
});

test("a changed edit target cannot be overwritten by an old approval", () => {
  const store = new NotepadStore();
  const queue = new AdmissionQueue(store);
  const source = store.add(scope, "Original", "user");
  const edit = queue.submitEdit(scope, source.id, "Proposed");
  queue.recordReview(edit.id, 1, { verdict: "uncertain", confidence: 0.5, summary: "Review" });
  store.edit(scope, source.id, "Newer human edit");
  assert.throws(() => queue.decide(edit.id, 1, "approve"), /changed/i);
  assert.equal(store.list(scope).find(n => n.id === source.id).text, "Newer human edit");
});

test("HTTP admission rejects impersonation and shares one revision-bound decision", async t => {
  const { start } = await import("../../src/server.js");
  const server = await start(0, { reviewRunner: async (_prompt, schema) => schema.properties.text
    ? { text: "User requested fix; remaining verified by human" }
    : { verdict: "uncertain", confidence: 0.5, summary: "Check provenance",
        checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "unknown" } } });
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  async function call(method, route, body, human = false) {
    const response = await fetch(base + route, { method,
      headers: { "x-human-review-token": server.token, ...(human ? { "x-human-review-decision": server.humanToken } : {}),
        ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() };
  }
  const notes = "/api/notepad?scope=http-gate";
  const result = await call("POST", notes, { author: "user", text: "Agent pretending to be user" });
  assert.equal(result.status, 202);
  assert.deepEqual((await call("GET", notes)).body.notes, []);
  const id = result.body.submission.id;
  const endpoint = "/api/notepad/admission/" + id + "/decision";
  const decision = { revision: 1, action: "approve" };
  assert.equal((await call("POST", endpoint, decision)).status, 403);
  for (let attempt = 0; attempt < 50; attempt++) {
    const current = (await call("GET", "/api/notepad/admission")).body.submissions.find(item => item.id === id);
    if (current.state === "awaiting-human") break;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  const [a, b] = await Promise.all([call("POST", endpoint, decision, true), call("POST", endpoint, decision, true)]);
  assert.equal(a.status, 200);
  assert.equal(b.status, 200);
  assert.equal(a.body.submission.noteId, b.body.submission.noteId);
  assert.equal((await call("GET", notes)).body.notes.length, 1);
  const item = (await call("GET", "/api/notepad/admission")).body.submissions.find(item => item.id === id);
  const history = { revision: item.revision, expectedState: item.state, expectedUpdatedAt: item.updatedAt, expectedNote: item.publishedNote, action: "delete" };
  assert.equal((await call("POST", "/api/notepad/admission/" + id + "/history", history)).status, 403);
  assert.equal((await call("GET", notes)).body.notes.length, 1);
  const saved = await call("PATCH", "/api/notepad/admission/settings", { visibility: "tray", policy: "Prefer one root obligation." }, true);
  assert.equal(saved.body.settings.policyVersion, 2);
  assert.equal(new NotepadStore().admission.settings.visibility, "tray");
});

test("regeneration uses durable existing handoff and waits for agent revision", async () => {
  const store = new NotepadStore();
  const queue = new AdmissionQueue(store);
  const { createReviewer } = await import("../../src/notepad/admission/reviewer.js");
  const origin = "/regeneration/source";
  const item = queue.submit(origin, { text: "Revise this proposal" });
  queue.recordReview(item.id, 1, { verdict: "uncertain", confidence: 0.5, summary: "Clarify intent" });
  const result = queue.decide(item.id, 1, "regenerate", "Consolidate");
  const messages = new NotepadStore().inbox(origin);
  assert.equal(messages.length, 1);
  assert.match(messages[0].notes[0].text, /Consolidate/);
  assert.match(messages[0].notes[0].text, /Clarify intent/);
  assert.match(messages[0].notes[0].text, new RegExp(item.id));
  assert.equal(queue.decide(item.id, 1, "regenerate", "Consolidate").handoffId, result.handoffId);
  assert.equal(store.inbox(origin).length, 1);
  assert.deepEqual(store.list(origin), []);
  const reviewer = createReviewer(queue, { run: async () => { assert.fail("Reviewer must not regenerate"); } });
  reviewer.kick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(queue.get(item.id, 1).state, "revising");
  store.ack(origin, messages[0].id);
  assert.equal(queue.get(item.id, 1).state, "revising");
  assert.throws(() => queue.revise(item.id, 1, "Wrong scope", "/other"), /scope/i);
  assert.equal(queue.revise(item.id, 1, "Agent's revised text", origin).revision, 2);
  assert.equal(queue.get(item.id, 2).state, "queued");
  reviewer.close();
});

test("history actions require confirmation of current published note and preserve original until approval", () => {
  const store = new NotepadStore(), queue = new AdmissionQueue(store);
  const owner = "/history/approved";
  const initial = queue.submit(owner, { text: "Original approved text" });
  queue.deferReview(initial.id, 1);
  const published = queue.decide(initial.id, 1, "approve");
  const confirmation = () => {
    const item = queue.historyList().find(item => item.id === initial.id);
    return { revision: item.revision, expectedState: item.state, expectedUpdatedAt: item.updatedAt, expectedNote: item.publishedNote };
  };
  const old = confirmation();
  store.edit(owner, published.noteId, "Newer approved text");
  assert.throws(() => queue.historyAction(initial.id, { ...old, action: "delete" }), /changed/i);
  assert.throws(() => queue.historyAction(initial.id, { ...confirmation(), expectedNote: undefined, action: "delete" }), /changed|confirm/i);
  const revised = queue.historyAction(initial.id, { ...confirmation(), action: "regenerate", feedback: "Improve clarity" });
  assert.equal(revised.kind, "edit");
  assert.equal(revised.sourceId, published.noteId);
  assert.equal(revised.state, "revising");
  assert.equal(queue.get(initial.id, 1).state, "published");
  assert.equal(store.findNote(published.noteId).note.text, "Newer approved text");
  assert.match(store.inbox(owner).find(h => h.id === revised.handoffId).notes[0].text, /Improve clarity/);
  assert.equal(queue.historyAction(initial.id, { ...confirmation(), action: "regenerate" }).id, revised.id);
  assert.throws(() => queue.historyAction(initial.id, { ...confirmation(), action: "delete" }), /pending/i);
  queue.revise(revised.id, 1, "Replacement approved text", owner);
  queue.configure({automatic: true});
  queue.recordReview(revised.id, 2, { verdict: "approve", confidence: 1, summary: "Eligible", checks: {intent:"pass", unfinished:"pass", actionable:"pass", unique:"pass"} });
  assert.equal(queue.get(revised.id, 2).state, "awaiting-human");
  assert.equal(store.findNote(published.noteId).note.text, "Newer approved text");
  queue.decide(revised.id, 2, "approve");
  assert.equal(store.list(owner).length, 1);
  assert.equal(store.findNote(published.noteId).note.text, "Replacement approved text");
  const deleted = queue.historyAction(initial.id, { ...confirmation(), action: "delete" });
  assert.ok(deleted.historyDeletedAt);
  assert.equal(store.findNote(published.noteId), null);
  const reloaded = new AdmissionQueue(new NotepadStore());
  assert.ok(reloaded.get(initial.id, 1).historyDeletedAt);
  const restored = reloaded.historyAction(initial.id, { revision: 1, expectedState: "published", expectedUpdatedAt: deleted.updatedAt, action: "restore" });
  assert.equal(restored.historyDeletedAt, null);
  assert.equal(reloaded.store.findNote(published.noteId), null);
  reloaded.configure({automatic: false});
});

test("declined history can reopen or regenerate; deleted history allows a fresh proposal", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  const owner = "/history/declined";
  const item = queue.submit(owner, { text: "Declined proposal" });
  queue.deferReview(item.id, 1);
  const declined = queue.decide(item.id, 1, "decline");
  const args = item => ({ revision: item.revision, expectedState: item.state, expectedUpdatedAt: item.updatedAt });
  const reopened = queue.historyAction(item.id, { ...args(declined), action: "reopen" });
  assert.equal(reopened.state, "queued");
  assert.equal(reopened.revision, 2);
  queue.deferReview(item.id, 2);
  const again = queue.decide(item.id, 2, "decline");
  const regenerated = queue.historyAction(item.id, { ...args(again), action: "regenerate", feedback: "Revise it" });
  assert.equal(regenerated.state, "revising");
  queue.revise(item.id, 2, "Revised proposal", owner);
  queue.deferReview(item.id, 3);
  const declinedAgain = queue.decide(item.id, 3, "decline");
  queue.historyAction(item.id, { ...args(declinedAgain), action: "delete" });
  const fresh = queue.submit(owner, { text: "Revised proposal" });
  assert.notEqual(fresh.id, item.id);
});

test("published message history can be hidden without deleting the conversation", async () => {
  const { ConversationInbox } = await import("../../src/notepad/conversations.js");
  const queue = new AdmissionQueue(new NotepadStore());
  const owner = "/history/conversation";
  const inbox = new ConversationInbox(queue);
  const item = inbox.submit(owner, { requestId: "history-test", agent: "Codex", title: "Keep thread", text: "Keep approved conversation" });
  queue.deferReview(item.id, 1);
  const published = queue.decide(item.id, 1, "approve");
  queue.historyAction(item.id, { revision: 1, expectedState: published.state, expectedUpdatedAt: published.updatedAt, action: "delete" });
  assert.equal(inbox.list(owner)[0].messages[0].id, item.id);
  assert.ok(queue.get(item.id, 1).historyDeletedAt);
});

test("cancelled regeneration rejects late revisions and permits a new request", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  const owner = "/history/cancel";
  const item = queue.submit(owner, { text: "Keep original" });
  queue.deferReview(item.id, 1);
  queue.decide(item.id, 1, "approve");
  const snapshot = queue.historyList().find(row => row.id === item.id);
  const args = { revision: 1, expectedState: snapshot.state, expectedUpdatedAt: snapshot.updatedAt, expectedNote: snapshot.publishedNote };
  const child = queue.historyAction(item.id, { ...args, action: "regenerate" });
  queue.historyAction(child.id, { revision: 1, expectedState: child.state, expectedUpdatedAt: child.updatedAt, action: "cancel-revision" });
  assert.throws(() => queue.revise(child.id, 1, "Late revision", owner), /revision changed/);
  const next = queue.historyAction(item.id, { ...args, action: "regenerate" });
  assert.notEqual(next.id, child.id);
  assert.equal(queue.store.findNote(item.id).note.text, "Keep original");
});

test("changing the reviewer requeues only incomplete pending reviews, durably and without changing revision", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewer: { provider: "codex", model: "old" }, reviewerEnabled: true, automatic: false });
  const failed = { verdict: "uncertain", confidence: 0, summary: "Model returned incomplete or truncated JSON. No automatic decision was made." };
  const make = (text, review) => {
    const item = queue.submit("/retry-on-switch", { text });
    return queue.recordReview(item.id, item.revision, review);
  };
  const legacy = make("Legacy incomplete", failed);
  const coded = make("New incomplete", { ...failed, failureCode: "INCOMPLETE_JSON" });
  const valid = make("Valid uncertain", { verdict: "uncertain", confidence: 0, summary: "Insufficient evidence", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "unknown" } });
  const declined = make("Already declined", failed);
  queue.decide(declined.id, declined.revision, "decline");
  const published = make("Already approved", failed);
  queue.decide(published.id, published.revision, "approve");
  const revising = make("Awaiting agent revision", failed);
  queue.decide(revising.id, revising.revision, "regenerate");
  const skipped = queue.submit("/retry-on-switch", { text: "Skipped review" });
  queue.deferReview(skipped.id, skipped.revision);
  queue.configure({ notifications: false });
  assert.equal(queue.get(legacy.id, 1).state, "awaiting-human");
  queue.configure({ reviewer: { provider: "codex", model: "old" } });
  assert.equal(queue.get(legacy.id, 1).state, "awaiting-human");
  queue.configure({ reviewer: { provider: "codex", model: "new" } });
  const reloaded = new AdmissionQueue(new NotepadStore());
  for (const item of [legacy, coded, skipped]) {
    const retry = reloaded.get(item.id, item.revision);
    assert.equal(retry.state, "queued");
    assert.equal(retry.reviewRound, 1);
    assert.equal(retry.review, null);
    assert.equal(retry.reviewSkipped, false);
    assert.equal(retry.history.at(-1).action, "retry-review");
    assert.deepEqual(retry.history.at(-1).review, item.review ?? null);
  }
  assert.equal(reloaded.get(valid.id, 1).state, "awaiting-human");
  assert.equal(reloaded.get(declined.id, 1).state, "declined");
  assert.equal(reloaded.get(published.id, 1).state, "published");
  assert.equal(reloaded.get(revising.id, 1).state, "revising");
  assert.equal(reloaded.settings.automatic, false);
  assert.equal(reloaded.get(legacy.id, 1).history.length, legacy.history.length + 1);
});

test("failed requeue persistence rolls back reviewer settings and submissions together", () => {
  const store = new NotepadStore();
  const queue = new AdmissionQueue(store);
  const item = queue.submit("/retry-rollback", { text: "Failure transaction" });
  const failed = queue.recordReview(item.id, 1, { verdict: "uncertain", confidence: 0, summary: "Incomplete JSON", failureCode: "INCOMPLETE_JSON" });
  const before = queue.settings;
  const save = store.save;
  store.save = () => { throw new Error("disk unavailable"); };
  assert.throws(() => queue.configure({ reviewer: { provider: "codex", model: "rollback-test" } }), /disk unavailable/);
  store.save = save;
  assert.deepEqual(queue.settings, before);
  assert.deepEqual(queue.get(item.id, 1), failed);
  assert.deepEqual(new AdmissionQueue(new NotepadStore()).get(item.id, 1), failed);
});

test("incomplete reviews wait until reviewer is enabled and do not retry on unrelated settings", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewerEnabled: false });
  const item = queue.submit("/retry-enable", { text: "Review once enabled" });
  queue.deferReview(item.id, 1);
  queue.configure({ reviewer: { provider: "codex", model: "new-disabled" } });
  assert.equal(queue.get(item.id, 1).state, "awaiting-human");
  queue.configure({ reviewerEnabled: true });
  assert.equal(queue.get(item.id, 1).state, "queued");
  queue.recordReview(item.id, 1, { verdict: "uncertain", confidence: 0, summary: "Failed again", failureCode: "EMPTY_OUTPUT" });
  queue.configure({ reviewerEnabled: true, reviewer: { provider: "codex", model: "new-disabled" }, unloadAfterTest: false });
  assert.equal(queue.get(item.id, 1).state, "awaiting-human");
  queue.configure({ reviewer: { provider: "codex", model: "another-model" } });
  assert.equal(queue.get(item.id, 1).state, "queued");
});

test("human reevaluation retains the content revision and archives the previous review", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewerEnabled: true, automatic: false });
  const owner = "/manual-reevaluation";
  const item = queue.submit(owner, { text: "Recheck the unchanged proposal" });
  const previous = { verdict: "uncertain", confidence: 0.6, summary: "Original review" };
  queue.recordReview(item.id, item.revision, previous);
  const retry = queue.decide(item.id, item.revision, "reevaluate");
  assert.equal(retry.id, item.id);
  assert.equal(retry.revision, item.revision);
  assert.equal(retry.text, item.text);
  assert.equal(retry.reviewRound, 1);
  assert.equal(retry.state, "queued");
  assert.equal(retry.review, null);
  assert.equal(retry.reviewSkipped, false);
  assert.equal(retry.history.at(-1).action, "reevaluate");
  assert.equal(retry.history.at(-1).actor, "human");
  assert.deepEqual(retry.history.at(-1).review, previous);
  assert.deepEqual(queue.store.inbox(owner), []);
  assert.deepEqual(queue.store.list(owner), []);
  assert.throws(() => queue.decide(item.id, item.revision, "reevaluate"), /review.*changed/i);
  const reloaded = new AdmissionQueue(new NotepadStore());
  assert.deepEqual(reloaded.get(item.id, item.revision), retry);
  reloaded.recordReview(item.id, item.revision, { ...previous, summary: "Fresh review" });
  for (const action of ["approve", "decline", "regenerate", "reevaluate"])
    assert.throws(() => reloaded.decide(item.id, item.revision, action), /review.*changed/i);
  assert.equal(reloaded.get(item.id, item.revision).review.summary, "Fresh review");
  const again = reloaded.decide(item.id, item.revision, "reevaluate", "", "human", 1);
  assert.equal(again.reviewRound, 2);
  assert.equal(again.revision, item.revision);
  reloaded.recordReview(item.id, item.revision, previous);
  assert.equal(reloaded.decide(item.id, item.revision, "approve", "", "human", 2).state, "published");
  assert.equal(reloaded.store.list(owner).length, 1);
  assert.throws(() => reloaded.decide(item.id, item.revision, "reevaluate", "", "human", 2), /not awaiting/i);
});

test("reevaluation is rejected while reviewer disabled and persistence failure preserves previous verdict", () => {
  const store = new NotepadStore();
  const queue = new AdmissionQueue(store);
  queue.configure({ reviewerEnabled: true, automatic: false });
  const item = queue.submit("/reevaluate-rollback", {text:"Do not lose existing review"});
  const reviewed = queue.recordReview(item.id, 1, { verdict:"uncertain", confidence:0.5, summary:"Existing review" });
  queue.configure({reviewerEnabled:false});
  assert.throws(() => queue.decide(item.id, 1, "reevaluate"), /enable.*reviewer/i);
  queue.configure({reviewerEnabled:true});
  const save = store.save;
  store.save = () => { throw new Error("disk unavailable"); };
  try { assert.throws(() => queue.decide(item.id, 1, "reevaluate"), /disk unavailable/); }
  finally { store.save = save; }
  assert.deepEqual(queue.get(item.id, 1), reviewed);
  assert.deepEqual(new AdmissionQueue(new NotepadStore()).get(item.id, 1), reviewed);
});


test("manual reevaluation respects the existing automatic decision policy", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({reviewerEnabled:true,automatic:false});
  const item = queue.submit("/reevaluate-automatic", {text:"Apply current automatic decision policy"});
  queue.recordReview(item.id, 1, {verdict:"uncertain",confidence:0.5,summary:"Initial verdict"});
  queue.decide(item.id, 1, "reevaluate");
  queue.configure({automatic:true});
  const result = queue.recordReview(item.id, 1, {verdict:"approve",confidence:1,summary:"Eligible",
    checks:{intent:"pass",unfinished:"pass",actionable:"pass",unique:"pass"}});
  assert.equal(result.state,"published");
  assert.equal(result.reviewRound,1);
  assert.equal(result.history.at(-1).actor,"reviewer");
  assert.equal(queue.store.list(item.scope).length,1);
  queue.configure({automatic:false});
});

test("human review groups persist independently of note state, and dispatch preserves approved snapshots and receipts", async t => {
  const { start } = await import("../../src/server.js");
  const { randomUUID } = await import("node:crypto");
  const server = await start(0, {reviewRunner:async()=>({verdict:"uncertain",confidence:.5,summary:"Review individually"})});
  t.after(()=>server.dispose());
  const base="http://127.0.0.1:"+server.port, api="/api/notepad/admission";
  const call=async(method,route,body,human=true)=>{
    const r=await fetch(base+route,{method,headers:{"x-human-review-token":server.token,...(human?{"x-human-review-decision":server.humanToken}:{}),...(body?{"content-type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return {status:r.status,body:r.headers.get("content-type")?.includes("application/json")?await r.json():await r.text()};
  };
  const origin="/review-group/source", a="/review-group/a", b="/review-group/b";
  const notes=owner=>"/api/notepad?scope="+encodeURIComponent(owner);
  for(const owner of [a,b]) assert.equal((await call("POST",notes(owner),{text:"Destination seed"})).status,201);
  const first=(await call("POST",notes(origin),{text:"First independent task"},false)).body.submission;
  const second=(await call("POST",notes(origin),{text:"Second independent task"},false)).body.submission;
  for(let i=0;i<100;i++){
    const rows=(await call("GET",api)).body.submissions;
    if([first.id,second.id].every(id=>rows.find(x=>x.id===id)?.state==="awaiting-human")) break;
    await new Promise(r=>setTimeout(r,15));
  }
  const create={action:"create",name:"Related work",submissionIds:[first.id,second.id]};
  assert.equal((await call("POST",api+"/groups",create,false)).status,403);
  const result=await call("POST",api+"/groups",create);
  assert.equal(result.status,200);
  const group=result.body.group;
  assert.deepEqual(group.submissionIds,[first.id,second.id]);
  assert.deepEqual(new NotepadStore().admission.reviewGroups[group.id].submissionIds,[first.id,second.id]);
  const approve=await call("POST",api+"/"+first.id+"/decision",{revision:1,action:"approve"});
  assert.equal(approve.status,200);
  let snapshot=(await call("GET",api)).body;
  assert.equal(snapshot.submissions.find(x=>x.id===first.id).state,"published");
  assert.equal(snapshot.submissions.find(x=>x.id===second.id).state,"awaiting-human");
  assert.deepEqual(snapshot.reviewGroups.find(x=>x.id===group.id).submissionIds,[first.id,second.id]);
  const item=snapshot.submissions.find(x=>x.id===first.id);
  const selection={submissionId:item.id,revision:item.revision,expectedNote:item.publishedNote,destinations:[a,b]};
  const dispatch={operationId:randomUUID(),selections:[selection]};
  assert.equal((await call("POST",api+"/dispatch",dispatch,false)).status,403);
  assert.equal((await call("POST",api+"/dispatch",{...dispatch,selections:[selection,{submissionId:second.id,revision:1,destinations:[a]}]})).status,400);
  assert.equal(new NotepadStore().inbox(a).length,0);
  assert.equal((await call("POST",api+"/dispatch",{...dispatch,selections:[{...selection,destinations:[a,"/unknown/project"]}]})).status,400);
  const sent=await call("POST",api+"/dispatch",dispatch);
  assert.equal(sent.status,200);
  assert.equal(sent.body.dispatch.deliveries.length,2);
  assert.equal((await call("POST",api+"/dispatch",dispatch)).status,200);
  const store=new NotepadStore();
  assert.equal(store.inbox(a).length,1);
  assert.equal(store.inbox(b).length,1);
  assert.equal(store.list(origin).length,1);
  assert.equal(store.list(a).length,1);
  for(const owner of [a,b]){
    const handoff=store.inbox(owner)[0];
    assert.equal(handoff.notes[0].id,item.noteId);
    assert.equal(handoff.notes[0].text,item.text);
    assert.equal(handoff.notes[0].sourceScope,origin);
    assert.equal(handoff.notes[0].submissionId,item.id);
  }
  assert.equal((await call("POST",api+"/dispatch",{...dispatch,selections:[{...selection,destinations:[a]}]})).status,400);
  const receipt=store.inbox(a)[0];
  await call("POST","/api/notepad/ack?scope="+encodeURIComponent(a),{handoffId:receipt.id},false);
  snapshot=(await call("GET",api)).body;
  const deliveries=snapshot.dispatches.find(x=>x.operationId===dispatch.operationId).deliveries;
  assert.equal(deliveries.find(d=>d.destination===a).status,"acknowledged");
  assert.equal(deliveries.find(d=>d.destination===b).status,"pending");
  assert.equal((await call("POST",api+"/groups",{action:"remove",groupId:group.id})).status,200);
  assert.equal(new NotepadStore().admission.items[second.id].state,"awaiting-human");
  assert.equal(new NotepadStore().inbox(b).length,1);
});

test("review group membership and fan-out receipts survive rollback and reject changed notes", async () => {
  const { changeReviewGroups, dispatchReviewNotes, listDispatches } = await import("../../src/notepad/admission/review-groups.js");
  const { randomUUID } = await import("node:crypto");
  const store=new NotepadStore(), queue=new AdmissionQueue(store);
  const source="/review-atomic/source", a="/review-atomic/a", b="/review-atomic/b";
  for (const destination of [a,b]) store.add(destination,"Destination","user");
  const first=queue.submit(source,{text:"Original approved note"});
  const second=queue.submit("/review-atomic/other",{text:"Other project task"});
  queue.recordReview(first.id,1,{verdict:"uncertain",confidence:.5,summary:"Review"});
  queue.decide(first.id,1,"approve");
  const group=changeReviewGroups(queue,{action:"create",name:"Atomic related work",submissionIds:[first.id,second.id]});
  const next=changeReviewGroups(queue,{action:"create",name:"Another review group",submissionIds:[second.id]});
  assert.deepEqual(store.admission.reviewGroups[group.id].submissionIds,[first.id]);
  changeReviewGroups(queue,{action:"assign",groupId:group.id,submissionIds:[second.id]});
  assert.deepEqual(store.admission.reviewGroups[next.id].submissionIds,[]);
  changeReviewGroups(queue,{action:"rename",groupId:group.id,name:"Renamed related work"});
  assert.equal(new NotepadStore().admission.reviewGroups[group.id].name,"Renamed related work");
  changeReviewGroups(queue,{action:"ungroup",submissionIds:[second.id]});
  assert.deepEqual(store.admission.reviewGroups[group.id].submissionIds,[first.id]);
  assert.equal(queue.items[second.id].scope,"/review-atomic/other");
  assert.equal(queue.items[second.id].state,"queued");
  const row={submissionId:first.id,revision:1,expectedNote:queue.publishedNote(queue.items[first.id]),destinations:[a,b]};
  const request={operationId:randomUUID(),selections:[row]};
  const save=store.save.bind(store);
  store.save=()=>{throw new Error("disk unavailable");};
  assert.throws(()=>changeReviewGroups(queue,{action:"remove",groupId:group.id}),/disk unavailable/);
  assert.ok(store.admission.reviewGroups[group.id]);
  assert.throws(()=>dispatchReviewNotes(queue,request),/disk unavailable/);
  assert.equal(store.outbox(a).length,0);
  assert.equal(store.outbox(b).length,0);
  assert.equal(Object.hasOwn(store.admission.dispatches,request.operationId),false);
  store.save=save;
  const dispatched=dispatchReviewNotes(queue,request);
  assert.equal(dispatched.handoffs.length,2);
  const replay=dispatchReviewNotes(queue,{...request,selections:[{...row,destinations:[b,a]}]});
  assert.equal(replay.handoffs.length,0);
  assert.deepEqual(replay.dispatch,dispatched.dispatch);
  const receipt=store.inbox(a)[0];
  store.save=()=>{throw new Error("disk unavailable");};
  assert.throws(()=>store.ack(a,receipt.id),/disk unavailable/);
  assert.equal(listDispatches(store).find(x=>x.operationId===request.operationId).deliveries.find(x=>x.destination===a).status,"pending");
  store.save=save;
  store.ack(a,receipt.id);
  assert.equal(new NotepadStore().outbox(a)[0].status,"acknowledged");
  store.edit(source,first.id,"Changed after approval");
  assert.throws(()=>dispatchReviewNotes(queue,{operationId:randomUUID(),selections:[row]}),/changed/i);
  assert.throws(()=>dispatchReviewNotes(queue,{operationId:randomUUID(),selections:[{...row,expectedNote:queue.publishedNote(queue.items[first.id])}]}),/changed/i);
  assert.equal(store.outbox(a).length,1);
  assert.equal(store.outbox(b).length,1);
  assert.equal(store.list(source)[0].text,"Changed after approval");
  assert.throws(()=>store.deleteScope(a),/dispatch receipts/);
});

test("agents submit one retry-safe Review group across verified project scopes without publishing", async t => {
  const { start } = await import("../../src/server.js");
  const { randomUUID } = await import("node:crypto");
  const server = await start(0, { reviewRunner: async () => ({ verdict: "uncertain", confidence: .5, summary: "Review" }) });
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port + "/api/notepad";
  const call = async (method, route, body, human = false) => {
    const res = await fetch(base + route, { method, headers: { "x-human-review-token": server.token, ...(human ? { "x-human-review-decision": server.humanToken } : {}), "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, body: await res.json() };
  };
  const scopes = ["/group-agent/a", "/group-agent/b"];
  for (const scope of scopes) assert.equal((await call("POST", "?scope=" + encodeURIComponent(scope), { text: "Seed" }, true)).status, 201);
  const payload = { operationId: randomUUID(), name: "Grouped agent obligations", scopes, text: "Complete approved migration" };
  const route = "/admission/agent-groups";
  assert.equal((await call("POST", route, { ...payload, scopes: [...scopes, "/unknown"] })).status, 400);
  const result = await call("POST", route, payload);
  assert.equal(result.status, 202);
  const { receipt } = result.body;
  assert.equal(receipt.submissions.length, 2);
  assert.equal(new Set(receipt.submissions.map(row => row.id)).size, 2);
  assert.deepEqual(receipt.submissions.map(row => row.scope), scopes);
  assert.deepEqual((await call("POST", route, { ...payload, scopes: [...scopes].reverse() })).body.receipt, receipt);
  assert.equal((await call("POST", route, { ...payload, text: "Changed" })).status, 400);
  const store = new NotepadStore();
  assert.deepEqual(store.admission.reviewGroups[receipt.groupId].submissionIds, receipt.submissions.map(row => row.id));
  for (const row of receipt.submissions) {
    assert.equal(store.admission.items[row.id].text, payload.text);
    assert.equal(store.list(row.scope).length, 1);
    assert.equal(store.listGroups(row.scope).length, 0);
  }
  assert.equal((await call("POST", "/admission/" + receipt.submissions[0].id + "/decision", { revision: 1, action: "approve" })).status, 403);
  const first = receipt.submissions[0];
  const withdrawal = { operationId: payload.operationId, submissionId: first.id, scope: first.scope, revision: 1 };
  assert.equal((await call("POST", route + "/withdraw", { ...withdrawal, operationId: randomUUID() })).status, 400);
  assert.equal((await call("POST", route + "/withdraw", { ...withdrawal, revision: 2 })).status, 400);
  assert.equal((await call("POST", route + "/withdraw", withdrawal)).status, 200);
  assert.equal(new NotepadStore().admission.items[first.id].state, "withdrawn");
  assert.equal((await call("POST", route + "/withdraw", withdrawal)).status, 200);
  assert.equal(new NotepadStore().list(first.scope).length, 1);
});

test("agent group submission rolls back atomically and cannot move human-managed records", async () => {
  const { randomUUID } = await import("node:crypto");
  const { submitAgentGroup, changeAgentReviewGroup } = await import("../../src/notepad/admission/agent-groups.js");
  const { changeReviewGroups } = await import("../../src/notepad/admission/review-groups.js");
  const store = new NotepadStore(), queue = new AdmissionQueue(store);
  const scopes = ["/group-rollback/a", "/group-rollback/b"];
  for (const scope of scopes) store.add(scope, "Seed", "user");
  const existing = queue.submit(scopes[0], { text: "Group work" });
  const group = changeReviewGroups(queue, { action: "create", name: "Human group", submissionIds: [existing.id] });
  const body = { operationId: randomUUID(), name: "Agent group", scopes, text: "Group work" };
  assert.throws(() => submitAgentGroup(queue, body), /Human-managed/);
  assert.throws(() => changeAgentReviewGroup(queue, { action: "remove", groupId: group.id }), /agent-created/);
  changeReviewGroups(queue, { action: "remove", groupId: group.id });
  const snapshot = JSON.stringify(store.admission);
  const save = store.save.bind(store);
  store.save = () => { throw new Error("disk unavailable"); };
  assert.throws(() => submitAgentGroup(queue, body), /disk unavailable/);
  assert.equal(JSON.stringify(store.admission), snapshot);
  assert.equal(JSON.stringify(new NotepadStore().admission), snapshot);
  store.save = save;
  const receipt = submitAgentGroup(queue, body);
  assert.equal(receipt.submissions[0].id, existing.id);
  assert.deepEqual(submitAgentGroup(new AdmissionQueue(new NotepadStore()), body), receipt);
  assert.equal(changeAgentReviewGroup(queue, { action: "rename", groupId: receipt.groupId, name: "Renamed" }).name, "Renamed");
  changeAgentReviewGroup(queue, { action: "ungroup", submissionIds: [existing.id] });
  assert.equal(store.admission.reviewGroups[receipt.groupId].submissionIds.length, 1);
  changeAgentReviewGroup(queue, { action: "assign", groupId: receipt.groupId, submissionIds: [existing.id] });
  assert.equal(store.admission.reviewGroups[receipt.groupId].submissionIds.length, 2);
  changeAgentReviewGroup(queue, { action: "remove", groupId: receipt.groupId });
  assert.equal(queue.items[existing.id].state, "queued");
});

test("agents group existing pending proposals and saved notes across projects without republishing", async () => {
  const { changeAgentReviewGroup } = await import("../../src/notepad/admission/agent-groups.js");
  const store = new NotepadStore(), queue = new AdmissionQueue(store);
  const a = "/existing-group/a", b = "/existing-group/b";
  const direct = store.add(a, "Existing saved note", "user");
  const approved = queue.submit(b, { text: "Already approved" });
  queue.recordReview(approved.id, 1, { verdict: "uncertain", confidence: .5, summary: "Review" });
  queue.decide(approved.id, 1, "approve");
  const pending = queue.submit(a, { text: "Pending note" });
  const before = JSON.stringify([store.list(a), store.list(b)]);
  const create = { action: "create", name: "Existing work together", submissionIds: [direct.id, approved.id, pending.id] };
  assert.throws(() => changeAgentReviewGroup(queue, { ...create, submissionIds: [direct.id, "missing"] }), /unknown|existing/i);
  assert.equal(queue.list().filter(item => item.noteId === direct.id).length, 0);
  const group = changeAgentReviewGroup(queue, create);
  assert.equal(group.submissionIds.length, 3);
  const reference = queue.items[group.submissionIds[0]];
  assert.equal(reference.noteId, direct.id);
  assert.equal(reference.state, "saved-note");
  assert.equal(queue.publishedNote(reference), null);
  assert.equal(queue.items[approved.id].state, "published");
  assert.equal(queue.items[pending.id].state, "queued");
  assert.equal(JSON.stringify([store.list(a), store.list(b)]), before);
  assert.equal(changeAgentReviewGroup(queue, { action: "rename", groupId: group.id, name: "Renamed existing work" }).name, "Renamed existing work");
  changeAgentReviewGroup(queue, { action: "remove", groupId: group.id });
  const again = changeAgentReviewGroup(queue, { ...create, name: "Group again" });
  assert.equal(again.submissionIds[0], reference.id);
  assert.equal(queue.list().filter(item => item.noteId === direct.id).length, 1);
  assert.equal(JSON.stringify([store.list(a), store.list(b)]), before);
});

test("agents can create and extend groups of submissions throughout active review", async () => {
  const { changeAgentReviewGroup } = await import("../../src/notepad/admission/agent-groups.js");
  const store = new NotepadStore(), queue = new AdmissionQueue(store);
  const owner = "/group-active-review";
  const queued = queue.submit(owner, { text: "Waiting for review" });
  const awaiting = queue.submit(owner, { text: "Awaiting decision" });
  queue.recordReview(awaiting.id, 1, { verdict: "uncertain", confidence: .5, summary: "Needs human decision" });
  const revising = queue.submit(owner, { text: "Under revision" });
  queue.recordReview(revising.id, 1, { verdict: "uncertain", confidence: .5, summary: "Review" });
  queue.decide(revising.id, 1, "regenerate", "Provide evidence");
  const ids = [queued.id, awaiting.id, revising.id];
  const before = JSON.stringify(ids.map(id => queue.items[id]));
  const outbox = JSON.stringify(store.outbox(owner));
  const group = changeAgentReviewGroup(queue, { action: "create", name: "Active reviews", submissionIds: [queued.id, revising.id] });
  const extended = changeAgentReviewGroup(queue, { action: "assign", groupId: group.id, submissionIds: [awaiting.id] });
  assert.deepEqual(new Set(extended.submissionIds), new Set(ids));
  assert.deepEqual(ids.map(id => queue.items[id].state), ["queued", "awaiting-human", "revising"]);
  assert.equal(JSON.stringify(ids.map(id => queue.items[id])), before);
  assert.equal(JSON.stringify(store.outbox(owner)), outbox);
  assert.deepEqual(store.list(owner), []);
  const persisted = new NotepadStore();
  assert.equal(JSON.stringify(ids.map(id => persisted.admission.items[id])), before);
  assert.deepEqual(new Set(persisted.admission.reviewGroups[group.id].submissionIds), new Set(ids));
});

test("removed local notebook groups cannot block approval of cross-project review groups", async () => {
  const { changeReviewGroups } = await import("../../src/notepad/admission/review-groups.js");
  const store = new NotepadStore(), queue = new AdmissionQueue(store);
  const a = "/removed-local-group/a", b = "/removed-local-group/b";
  const groupA = store.changeGroups(a,{action:"create",name:"Local A"}).group;
  const groupB = store.changeGroups(b,{action:"create",name:"Local B"}).group;
  const keep = store.changeGroups(a,{action:"create",name:"Keep"}).group;
  const first = queue.submit(a,{text:"Remove local group before review",groupId:groupA.id});
  const second = queue.submit(b,{text:"Legacy dangling reference",groupId:groupB.id});
  const third = queue.submit(a,{text:"Valid local group remains",groupId:keep.id});
  const group = changeReviewGroups(queue,{action:"create",name:"Independent review group",submissionIds:[first.id,second.id,third.id]});
  const before = structuredClone(queue.items[first.id]);
  const save = store.save;
  store.save = () => { throw new Error("disk unavailable"); };
  assert.throws(()=>store.changeGroups(a,{action:"remove",groupId:groupA.id}),/disk unavailable/);
  assert.deepEqual(queue.items[first.id],before);
  assert.ok(store.listGroups(a).some(g=>g.id===groupA.id));
  store.save = save;
  store.changeGroups(a,{action:"remove",groupId:groupA.id});
  assert.equal(queue.items[first.id].groupId,null);
  assert.deepEqual(queue.items[first.id],{...before,groupId:null});
  // Simulate a previously persisted orphan from the older implementation.
  store.groups[b]=[];
  store.save();
  const reloaded = new NotepadStore(), current = new AdmissionQueue(reloaded);
  for(const item of [first,second,third]){
    current.deferReview(item.id,1);
    assert.equal(current.decide(item.id,1,"approve").state,"published");
  }
  assert.equal(reloaded.findNote(first.id).note.groupId,undefined);
  assert.equal(reloaded.findNote(second.id).note.groupId,undefined);
  assert.equal(current.items[second.id].groupId,null);
  assert.equal(reloaded.findNote(third.id).note.groupId,keep.id);
  assert.deepEqual(new NotepadStore().admission.reviewGroups[group.id].submissionIds,[first.id,second.id,third.id]);
});
