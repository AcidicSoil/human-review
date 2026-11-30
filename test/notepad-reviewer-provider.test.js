import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
const state = fs.mkdtempSync(path.join(os.tmpdir(), "hr-provider-"));
process.env.HUMAN_REVIEW_STATE_DIR = state;
process.on("exit", () => fs.rmSync(state, { recursive: true, force: true }));
const { NotepadStore } = await import("../src/notepad/store.js");
const { AdmissionQueue } = await import("../src/notepad/admission/queue.js");
const { runReview, checkReviewerConnection } = await import("../src/notepad/admission/reviewer.js");
const verdict = { verdict: "uncertain", confidence: 0.6, summary: "Needs evidence", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "unknown" } };

test("reviewer configuration persists, validates and resets automatic decisions on change", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  assert.equal(queue.settings.reviewer.provider, "codex");
  queue.configure({ automatic: true });
  const reviewer = { provider: "compatible", model: "local-model", baseUrl: "http://127.0.0.1:1234/v1", reasoning: "default" };
  const settings = queue.configure({ reviewer });
  assert.deepEqual(settings.reviewer, reviewer);
  assert.equal(settings.automatic, false);
  assert.deepEqual(new AdmissionQueue(new NotepadStore()).settings.reviewer, reviewer);
  assert.throws(() => queue.configure({ reviewer: { ...reviewer, apiKey: "secret" } }), /Unknown/);
  assert.throws(() => queue.configure({ reviewer: { ...reviewer, baseUrl: "http://remote.example/v1" } }), /HTTPS/);
  assert.throws(() => queue.configure({ reviewer: { provider: "openai", model: "" } }), /model/i);
});

test("real TanStack compatible adapter sends the configured model and schema", async t => {
  let seen;
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    seen = { url: req.url, body: JSON.parse(body) };
    if (seen.body.stream) {
      res.setHeader("content-type", "text/event-stream");
      const base = { id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "local-model" };
      for (const choice of [
        { index: 0, delta: { role: "assistant", content: JSON.stringify(verdict) }, finish_reason: null },
        { index: 0, delta: {}, finish_reason: "stop" },
      ]) res.write("data: " + JSON.stringify({ ...base, choices: [choice] }) + "\n\n");
      res.end("data: [DONE]\n\n");
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "chatcmpl-test", object: "chat.completion", created: 1, model: "local-model",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(verdict) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { provider: "compatible", model: "local-model", baseUrl: "http://127.0.0.1:" + server.address().port + "/v1", reasoning: "default" };
  assert.deepEqual(await runReview("Review synthetic submission", config), verdict);
  assert.equal(seen.url, "/v1/chat/completions");
  assert.equal(seen.body.model, "local-model");
  assert.ok(seen.body.response_format);
  assert.equal((await checkReviewerConnection(config)).ok, true);
});

test("switching reviewers discards an in-flight verdict and re-reviews the same submission", async () => {
  const { createReviewer } = await import("../src/notepad/admission/reviewer.js");
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewer: { provider: "codex" }, automatic: true });
  queue.configure({ automatic: true });
  const item = queue.submit("/provider-race", { text: "One review only" });
  let release;
  const first = new Promise(resolve => { release = resolve; });
  const calls = [];
  const reviewer = createReviewer(queue, { run: async (_prompt, _schema, _signal, config) => {
    calls.push(config.provider);
    return calls.length === 1 ? first : verdict;
  } });
  reviewer.kick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["codex"]);
  queue.configure({ reviewer: { provider: "openai", model: "test-model" } });
  release({ verdict: "approve", confidence: 1, summary: "Old", checks: { intent: "pass", unfinished: "pass", actionable: "pass", unique: "pass" } });
  for (let i = 0; i < 50 && reviewer.busy(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  reviewer.close();
  assert.deepEqual(calls, ["codex", "openai"]);
  assert.equal(queue.get(item.id, 1).state, "awaiting-human");
  assert.equal(queue.get(item.id, 1).reviewer.provider, "openai");
  assert.deepEqual(queue.store.list("/provider-race"), []);
});
