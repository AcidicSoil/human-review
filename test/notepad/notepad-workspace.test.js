import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const directory = fs.mkdtempSync(path.join(os.tmpdir(), "human-review-workspace-"));
process.env.HUMAN_REVIEW_STATE_DIR = directory;
process.on("exit", () => fs.rmSync(directory, { recursive: true, force: true }));
const { NotepadStore } = await import("../../src/notepad/store.js");
const { start } = await import("../../src/server.js");

test("aggregate reads retain independent project identities and never write state", async t => {
  const store = new NotepadStore();
  const first = path.join(directory, "projects/alpha");
  const second = path.join(directory, "work/alpha");
  const empty = path.join(directory, "projects/empty");
  for (const scope of [first, second, empty]) fs.mkdirSync(scope, { recursive: true });
  const a = store.add(first, "First <script>alert(1)</script>");
  const b = store.add(second, "Second");
  const e = store.add(empty, "Transient");
  store.remove(empty, e.id);
  const report = store.reportIssue(first, a.id, second, { expected: "Expected", actual: "Actual", steps: "Steps" });
  const handoff = store.send(second, [b.id]);
  const file = path.join(directory, "notepad.json");
  const before = fs.readFileSync(file, "utf8");
  const server = await start(0);
  t.after(() => server.dispose());
  const request = async (scopes = [], authenticated = true) => {
    const query = new URLSearchParams(scopes.map(scope => ["scope", scope]));
    const response = await fetch("http://127.0.0.1:" + server.port + "/api/notepad/workspace?" + query, {
      headers: authenticated ? { "x-human-review-token": server.token } : {},
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await request([], false)).status, 401);
  const all = await request();
  assert.equal(all.status, 200);
  assert.deepEqual(all.body.projects.map(project => project.scope), [first, empty, second]);
  const projects = new Map(all.body.projects.map(project => [project.scope, project]));
  assert.equal(projects.get(first).notes[0].id, a.id);
  assert.doesNotMatch(projects.get(first).notes[0].html, /<script>/);
  assert.equal(projects.get(second).notes[0].id, b.id);
  assert.equal(projects.get(second).reports[0].id, report.id);
  assert.equal(projects.get(second).reports[0].bugReport.sourceScope, first);
  assert.equal(projects.get(second).handoffs[0].id, handoff.id);
  assert.deepEqual(projects.get(empty).notes, []);
  assert.deepEqual((await request([second, first, second])).body.projects.map(project => project.scope), [first, second]);
  assert.deepEqual((await request([second])).body.projects.map(project => project.scope), [second]);
  assert.equal((await request([""])).status, 400);
  assert.equal((await request(["/unknown"])).status, 400);
  assert.equal(fs.readFileSync(file, "utf8"), before);
});

test("owner-required capture and stale revision checks preserve existing notes", async t => {
  const owner = path.join(directory, "capture-owner");
  const missing = path.join(directory, "missing-owner");
  const store = new NotepadStore();
  const seed = store.add(owner, "Original");
  const server = await start(0);
  t.after(() => server.dispose());
  const request = async (method, scope, body, id = "") => {
    const res = await fetch("http://127.0.0.1:" + server.port + "/api/notepad" + id + "?scope=" + encodeURIComponent(scope), {
      method, headers: { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await request("POST", missing, { text: "No", existingScope: true })).status, 409);
  assert.equal((await request("POST", owner, { text: "x".repeat(4001), existingScope: true })).status, 400);
  assert.equal((await request("POST", owner, { text: "x".repeat(4000), existingScope: true })).status, 201);
  const changed = await request("PATCH", owner, { text: "Updated", expectedUpdatedAt: seed.updatedAt }, "/" + seed.id);
  assert.equal(changed.status, 200);
  assert.equal((await request("PATCH", owner, { text: "Stale", expectedUpdatedAt: "old" }, "/" + seed.id)).status, 409);
  assert.equal((await request("GET", owner)).body.notes.find(note => note.id === seed.id).text, "Updated");
  assert.ok(!new NotepadStore().listScopes().includes(missing));
});

test("whole-notebook move checks confirmed roster beyond selection limit", () => {
  const store = new NotepadStore();
  const source = path.join(directory, "whole-source");
  const dest = path.join(directory, "whole-destination");
  store.add(dest, "Keep");
  const notes = Array.from({ length: 101 }, (_, i) => store.add(source, "Note " + i));
  store.setStatus(source, notes[0].id, "done");
  const expectedNoteIds = notes.map(note => note.id);
  const latest = store.add(source, "Added after confirmation");
  assert.throws(() => store.move(source, dest, undefined, { all: true, expectedNoteIds }), /contents changed/);
  assert.equal(store.list(source).length, 102);
  const moved = store.move(source, dest, undefined, { all: true, expectedNoteIds: [...expectedNoteIds, latest.id] });
  assert.equal(moved.length, 102);
  assert.equal(moved[0].status, "done");
  assert.equal(moved[0].createdAt, notes[0].createdAt);
  assert.equal(store.list(source).length, 0);
  assert.ok(store.listScopes().includes(source));
  assert.equal(new NotepadStore().list(dest).length, 103);
});

test("operation-keyed handoff replay preserves acknowledged immutable snapshot after restart", () => {
  const store = new NotepadStore();
  const owner = path.join(directory, "receipt-owner");
  const first = store.add(owner, "Original");
  const second = store.add(owner, "Other");
  const operationId = "00000000-0000-4000-8000-000000000001";
  const handoff = store.send(owner, [first.id], { operationId });
  store.edit(owner, first.id, "Changed");
  store.ack(owner, handoff.id);
  const restarted = new NotepadStore();
  const replay = restarted.send(owner, [first.id], { operationId });
  assert.equal(replay.id, handoff.id);
  assert.equal(replay.status, "acknowledged");
  assert.equal(replay.notes[0].text, "Original");
  assert.equal(restarted.outbox(owner).length, 1);
  assert.throws(() => restarted.send(owner, [second.id], { operationId }), /different notes/);
});

test("prepared deliveries survive server restart, snapshot edits and acknowledgment", async t => {
  const owner = path.join(directory, "prepared-owner");
  const store = new NotepadStore();
  const note = store.add(owner, "Confirmed snapshot");
  const operationId = "00000000-0000-4000-8000-000000000002";
  const payload = { noteIds: [note.id], operationId };
  let server = await start(0);
  t.after(() => server.dispose());
  const request = async (method, suffix, body) => {
    const res = await fetch("http://127.0.0.1:" + server.port + "/api/notepad" + suffix + "?scope=" + encodeURIComponent(owner), {
      method, headers: { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  assert.equal((await request("POST", "/send/prepare", payload)).status, 200);
  assert.equal((await request("GET", "/inbox")).body.handoffs.length, 0);
  assert.equal((await request("GET", "/workspace")).body.projects[0].pendingSends.length, 1);
  assert.equal((await request("POST", "/send/prepare", { ...payload, operationId: "00000000-0000-4000-8000-000000000003" })).status, 400);
  await request("PATCH", "/" + note.id, { text: "Edited later" });
  server.dispose();
  server = await start(0);
  const pending = (await request("GET", "/workspace")).body.projects[0].pendingSends;
  assert.equal(pending[0].notes[0].text, "Confirmed snapshot");
  const sent = await request("POST", "/send", payload);
  assert.equal(sent.status, 201);
  assert.equal(sent.body.handoff.notes[0].text, "Confirmed snapshot");
  assert.equal((await request("GET", "/workspace")).body.projects[0].pendingSends.length, 0);
  await request("POST", "/ack", { handoffId: sent.body.handoff.id });
  assert.equal((await request("POST", "/send", payload)).status, 200);
  assert.equal((await request("GET", "/inbox")).body.handoffs.length, 0);
  assert.equal((await request("GET", "")).body.notes[0].text, "Edited later");
});

test("moved reports retain source links and original destination deduplication", () => {
  const store = new NotepadStore();
  const source = path.join(directory, "report-source");
  const first = path.join(directory, "report-first");
  const second = path.join(directory, "report-second");
  for (const owner of [source, first, second]) fs.mkdirSync(owner, { recursive: true });
  const note = store.add(source, "Origin");
  store.add(second, "Keep");
  const details = { expected: "Expected", actual: "Actual", steps: "Steps" };
  const report = store.reportIssue(source, note.id, first, details);
  const other = store.reportIssue(source, note.id, second, details);
  assert.notEqual(report.id, other.id);
  store.promoteReport(first, report.id);
  store.move(first, second, [report.id]);
  store.setStatus(second, report.id, "done");
  const links = store.listWithReports(source)[0].reportedTo;
  assert.equal(links[0].currentScope, second);
  assert.equal(links[0].status, "done");
  assert.equal(store.reportIssue(source, note.id, first, details).id, report.id);
  assert.equal(store.list(source)[0].status, "pending");
});

test("prepared delivery cancellation does not deliver or mutate source", () => {
  const store = new NotepadStore();
  const owner = path.join(directory, "cancel-owner");
  const dest = path.join(directory, "cancel-dest");
  const note = store.add(owner, "Retain");
  store.add(dest, "Other");
  const operationId = "00000000-0000-4000-8000-000000000004";
  store.prepareSend(owner, [note.id], operationId);
  assert.throws(() => store.move(owner, dest, [note.id]), /Resolve prepared deliveries/);
  assert.equal(store.cancelPreparedSend(owner, operationId).operationId, operationId);
  const restarted = new NotepadStore();
  assert.deepEqual(restarted.pendingSends(owner), []);
  assert.deepEqual(restarted.inbox(owner), []);
  assert.equal(restarted.list(owner)[0].id, note.id);
});

test("attention is explicit, validated and independent of task completion", async t => {
  const owner = path.join(directory, "attention-owner");
  const server = await start(0);
  t.after(() => server.dispose());
  const request = async (method, body, id = "") => {
    const response = await fetch("http://127.0.0.1:" + server.port + "/api/notepad" + id + "?scope=" + encodeURIComponent(owner), {
      method, headers: { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() };
  };
  assert.equal((await request("POST", { text: "Invalid", attention: "guess" })).status, 400);
  const created = await request("POST", { text: "Approve rollout?", attention: "approval" });
  assert.equal(created.status, 201);
  assert.equal(created.body.note.attention, "approval");
  const id = "/" + created.body.note.id;
  const changed = await request("PATCH", { attention: "question" }, id);
  assert.equal(changed.body.note.attention, "question");
  assert.equal((await request("PATCH", { attention: "invalid" }, id)).status, 400);
  assert.equal((await request("PATCH", { attention: null, status: "done" }, id)).status, 400);
  assert.equal((await request("PATCH", { attention: null }, id)).body.note.status, "pending");
  assert.equal(new NotepadStore().list(owner)[0].attention, null);
  assert.equal((await request("PATCH", { attention: "decision" }, id)).status, 200);
  assert.equal((await request("PATCH", { status: "done" }, id)).body.note.attention, "decision");
});

test("workspace exposes only saved note membership in shared review groups", async t => {
  const { AdmissionQueue } = await import("../../src/notepad/admission/queue.js");
  const { changeReviewGroups } = await import("../../src/notepad/admission/review-groups.js");
  const { changeAgentReviewGroup } = await import("../../src/notepad/admission/agent-groups.js");
  const store=new NotepadStore(),queue=new AdmissionQueue(store);
  const a="/approved-group/a",b="/approved-group/b",c="/approved-group/c";
  const first=queue.submit(a,{text:"Approved group member A"}),second=queue.submit(b,{text:"Approved group member B"}),pending=queue.submit(c,{text:"Still awaiting approval"});
  for(const item of [first,second]) {queue.deferReview(item.id,1);queue.decide(item.id,1,"approve");}
  const saved=store.add(b,"Existing saved group note"),unrelated=store.add(a,"Unrelated saved note");
  const group=changeAgentReviewGroup(queue,{action:"create",name:"Approved cross-project group",submissionIds:[first.id,second.id,pending.id,saved.id]});
  const pendingOnly=changeReviewGroups(queue,{action:"create",name:"Pending-only group",submissionIds:[queue.submit(c,{text:"Another pending note"}).id]});
  const server=await start(0);t.after(()=>server.dispose());
  const call=async(scope="")=>{
    const response=await fetch("http://127.0.0.1:"+server.port+"/api/notepad/workspace"+(scope?"?scope="+encodeURIComponent(scope):""),{headers:{"x-human-review-token":server.token}});
    assert.ok(response.ok);return response.json();
  };
  const all=await call();
  const membership=all.savedReviewGroups.find(entry=>entry.id===group.id);
  assert.deepEqual(membership,{id:group.id,name:group.name,members:[{owner:a,noteId:first.id},{owner:b,noteId:second.id},{owner:b,noteId:saved.id}]});
  assert.ok(!all.savedReviewGroups.some(entry=>entry.id===pendingOnly.id));
  assert.ok(!membership.members.some(member=>member.noteId===unrelated.id||member.noteId===pending.id));
  const scoped=await call(b);
  assert.deepEqual(scoped.savedReviewGroups.find(entry=>entry.id===group.id).members,membership.members.slice(1));
});
