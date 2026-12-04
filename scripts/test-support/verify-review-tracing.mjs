import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const marker = "HUMAN_REVIEW_SYNTHETIC_PRIVATE_MARKER";
const verdict = { verdict: "uncertain", confidence: 0, summary: marker,
  checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "unknown" } };

async function fixture() {
  let calls = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: marker }] }));
    const content = ++calls === 1 ? "" : JSON.stringify(verdict);
    res.end(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return { server, baseUrl: "http://127.0.0.1:" + server.address().port + "/v1" };
}

async function readSpans(endpoint, traceId) {
  const url = new URL("/v1/projects/human-review-development/spans", endpoint);
  url.searchParams.set("trace_id", traceId);
  for (let i = 0; i < 20; i++) {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(3000) });
    if (response.ok) {
      const { data } = await response.json();
      if (data.length >= 3) return data;
    }
    await sleep(250);
  }
  throw new Error("Phoenix did not return the expected trace");
}

function verifySpans(spans, mode, traceId) {
  const root = spans.find(span => span.name === "connection-test");
  assert.ok(root && root.parent_id === null && root.status_code === "OK");
  const attempts = spans.filter(span => span.name === "review-attempt");
  assert.equal(attempts.length, 2);
  assert.ok(attempts.every(span => span.parent_id === root.context.span_id &&
    span.context.trace_id === traceId && span.span_kind === "LLM"));
  assert.deepEqual(attempts.map(span => span.status_code).toSorted(), ["ERROR", "OK"]);
  const success = attempts.find(span => span.status_code === "OK");
  assert.equal(success.attributes["llm.token_count.total"], 30);
  assert.equal(success.attributes["human_review.verdict"], "uncertain");
  assert.equal(success.attributes["human_review.check.intent"], mode === "diagnostic" ? "unknown" : undefined);
  assert.ok(root.events.some(event => event.name === "model-cleanup"));
  assert.ok(root.events.some(event => event.name === "structured-output" && JSON.stringify(event).includes("EMPTY_OUTPUT")));
  assert.ok(!JSON.stringify(spans).includes(marker), "Private fixture content escaped");
  assert.ok(spans.every(span => !Object.keys(span.attributes).some(key => ["input.value", "output.value", "llm.model_name"].includes(key))));
  return { traceId, mode, spans: spans.length, attempts: attempts.length, tokens: 30 };
}

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hr-phoenix-smoke-"));
process.env.HUMAN_REVIEW_STATE_DIR = dir;
process.env.HUMAN_REVIEW_TRACING_ENABLED = "true";
process.env.HUMAN_REVIEW_TRACING_PROJECT = "human-review-development";
process.env.HUMAN_REVIEW_COMPATIBLE_API_KEY = marker;
const mode = process.env.HUMAN_REVIEW_TRACING_MODE ?? "metadata";
const { loadTraceEndpoint, flushReviewTracing } = await import("../../src/notepad/admission/tracing.js");
const { checkReviewerConnection } = await import("../../src/notepad/admission/reviewer.js");
let server;
try {
  const endpoint = loadTraceEndpoint(process.env);
  assert.ok(endpoint, "Tracing configuration must be enabled and loopback-only, with no OTLP authorization headers");
  const backend = await fixture();
  server = backend.server;
  const result = await checkReviewerConnection({ provider: "compatible", model: marker, baseUrl: backend.baseUrl },
    undefined, { capacity: async () => {} }); // The synthetic HTTP fixture allocates no model or GPU.
  assert.equal(result.ok, true);
  assert.equal(result.structuredOutput.attempts, 2);
  const rows = (await fs.readFile(path.join(dir, "reviewer-diagnostics.jsonl"), "utf8")).trim().split("\n").map(JSON.parse);
  const traceId = rows.find(row => row.traceId)?.traceId;
  assert.match(traceId, /^[a-f0-9]{32}$/);
  await flushReviewTracing();
  console.log(JSON.stringify(verifySpans(await readSpans(endpoint, traceId), mode, traceId)));
} finally {
  server?.closeAllConnections();
  server?.close();
  await fs.rm(dir, { recursive: true, force: true });
}
