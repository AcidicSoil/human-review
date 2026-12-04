import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const state = fs.mkdtempSync(path.join(os.tmpdir(), "hr-tracing-"));
process.env.HUMAN_REVIEW_STATE_DIR = state;
process.on("exit", () => fs.rmSync(state, { recursive: true, force: true }));

const capacity = async () => {};
const verdict = { verdict: "uncertain", confidence: 0, summary: "PRIVATE_OUTPUT_MARKER", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "unknown" } };

async function listen(handler, t) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + server.address().port;
}

test("local tracing observes real reviews without exporting private content or changing decisions", async t => {
  const received = [];
  let unavailable = false;
  const collector = await listen(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received.push({ path: req.url, headers: req.headers, data: Buffer.concat(chunks) });
    res.writeHead(unavailable ? 503 : 200, { "content-type": "application/x-protobuf" });
    res.end();
  }, t);
  let calls = 0;
  const endpoint = await listen((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "PRIVATE_MODEL_MARKER" }] }));
    calls++;
    const content = calls === 1 ? "" : JSON.stringify(verdict);
    res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } }));
  }, t);
  process.env.HUMAN_REVIEW_TRACING_ENABLED = "true";
  process.env.HUMAN_REVIEW_TRACING_MODE = "diagnostic";
  process.env.HUMAN_REVIEW_TRACING_PROJECT = "human-review-development";
  process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT = collector + "/v1/traces";
  process.env.HUMAN_REVIEW_COMPATIBLE_API_KEY = "PRIVATE_CREDENTIAL_MARKER";
  delete process.env.OTEL_EXPORTER_OTLP_HEADERS;
  delete process.env.OTEL_EXPORTER_OTLP_TRACES_HEADERS;
  const { loadTraceEndpoint, flushReviewTracing } = await import("../../src/notepad/admission/tracing.js");
  const { runReview, checkReviewerConnection, createReviewer } = await import("../../src/notepad/admission/reviewer.js");
  const { NotepadStore } = await import("../../src/notepad/store.js");
  const { AdmissionQueue } = await import("../../src/notepad/admission/queue.js");
  const config = { provider: "compatible", model: "PRIVATE_MODEL_MARKER", baseUrl: endpoint + "/v1" };
  const env = { HUMAN_REVIEW_TRACING_ENABLED: "true" };
  assert.equal(loadTraceEndpoint({}), undefined);
  assert.equal(loadTraceEndpoint({ ...env, OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: "https://example.com/v1/traces" }), undefined);
  assert.equal(loadTraceEndpoint({ ...env, OTEL_EXPORTER_OTLP_HEADERS: "authorization=secret" }), undefined);
  assert.equal(loadTraceEndpoint({ ...env, OTEL_EXPORTER_OTLP_TRACES_HEADERS: "authorization=secret" }), undefined);
  assert.equal(loadTraceEndpoint({ ...env, HUMAN_REVIEW_TRACING_MODE: "development" }), undefined);
  assert.equal(loadTraceEndpoint(env), "http://127.0.0.1:6006/v1/traces");

  assert.deepEqual(await runReview("PRIVATE_INPUT_MARKER", config, undefined, { capacity }), verdict);
  assert.equal(calls, 2);
  assert.equal((await checkReviewerConnection(config, undefined, { capacity })).ok, true);
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewer: config, automatic: false });
  const item = queue.submit("/PRIVATE_SCOPE_MARKER", { text: "PRIVATE_NOTE_MARKER" });
  const reviewer = createReviewer(queue, { capacity });
  t.after(() => reviewer.close());
  reviewer.kick();
  for (let i = 0; i < 200 && reviewer.busy(); i++) await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(queue.get(item.id, 1).state, "awaiting-human");
  assert.deepEqual(queue.store.list("/PRIVATE_SCOPE_MARKER"), []);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(runReview("PRIVATE_CANCEL_MARKER", config, controller.signal, { capacity }));
  await flushReviewTracing();
  assert.ok(received.length, "OTLP HTTP exporter must send spans");
  assert.ok(received.every(r => r.path === "/v1/traces" && r.headers["content-type"] === "application/x-protobuf" && r.headers.authorization === undefined));
  const payload = Buffer.concat(received.map(r => r.data));
  for (const marker of ["human-review-development", "review", "connection-test", "submission-review", "review-attempt", "openinference.span.kind", "llm.token_count.prompt", "EMPTY_OUTPUT", "awaiting-human", "cancelled", "uncertain", "model-cleanup"]) {
    assert.ok(payload.indexOf(marker) !== -1, "missing trace field: " + marker);
  }
  for (const marker of ["PRIVATE_INPUT_MARKER", "PRIVATE_OUTPUT_MARKER", "PRIVATE_MODEL_MARKER", "PRIVATE_CREDENTIAL_MARKER", "PRIVATE_SCOPE_MARKER", "PRIVATE_NOTE_MARKER", "PRIVATE_CANCEL_MARKER", item.id, endpoint]) {
    assert.ok(payload.indexOf(marker) === -1, "private value exported: " + marker);
  }
  const diagnosticRows = fs.readFileSync(path.join(state, "reviewer-diagnostics.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
  assert.ok(diagnosticRows.some(row => /^[a-f0-9]{32}$/.test(row.traceId)));
  const priorExports = received.length;
  unavailable = true;
  assert.deepEqual(await runReview("PRIVATE_INPUT_MARKER", config, undefined, { capacity }), verdict);
  await flushReviewTracing();
  assert.ok(received.length > priorExports, "outage was actually exercised");
});
