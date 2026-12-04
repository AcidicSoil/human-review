import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { checkLocalCapacity, isLocalReviewer } from "./resource-guard.js";
import { normalizeReviewer, reviewerCredential, defaultReviewer } from "./config.js";
import { withLocalRuntime, prepareModelTest, finishModelTest } from "./model-test-lifecycle.js";
import { runSystemOne } from "./system-one.js";
import { probeLmStudio, runLmStudioReview } from "./lmstudio.js";
import { probeReviewer, runCompatibleReview } from "./compatible-review.js";
import { REVIEW_TIMEOUT_MS, reviewFailure, logReview, withReviewRetry } from "./diagnostics.js";

import { withReviewSpan, recordTraceOutcome, recordTraceReviewResult, recordTraceDisposition, recordTraceUsage, recordTraceStage, recordTraceFailure } from "./tracing.js";

const checks = ["intent", "unfinished", "actionable", "unique"];
const reviewSchema = JSON.parse(await fs.readFile(new URL("./agent/verdict.schema.json", import.meta.url), "utf8"));
const policy = await fs.readFile(new URL("./agent/SKILL.md", import.meta.url), "utf8");

function validateReview(value) {
  if (!value || !["approve", "reject", "uncertain"].includes(value.verdict) ||
      !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1 ||
      typeof value.summary !== "string" || value.summary.length > 4000 ||
      !checks.every(key => ["pass", "fail", "unknown"].includes(value.checks?.[key]))) {
    recordTraceStage({ stage: "validation", status: "failed", code: "INVALID_OUTPUT" });
    throw new Error("Invalid structured reviewer output");
  }
  const evaluated = [...checks.map(key => value.checks[key]), ...(value.policyCheck ? [value.policyCheck] : [])];
  const expected = evaluated.includes("fail") ? "reject"
    : evaluated.every(check => check === "pass") ? "approve" : "uncertain";
  const consistent = value.verdict === expected;
  recordTraceStage({ stage: "validation", status: consistent ? "passed" : "failed", ...(!consistent ? { code: "INVALID_OUTPUT" } : {}) });
  return { verdict: consistent ? value.verdict : "uncertain", confidence: consistent ? value.confidence : 0,
    summary: consistent ? value.summary : "Inconsistent reviewer verdict. " + value.summary,
    checks: Object.fromEntries(checks.map(key => [key, value.checks[key]])),
    ...(value.judgments ? { judgments: value.judgments } : {}),
    ...(value.decisionModel ? { decisionModel: value.decisionModel } : {}),
    ...(value.judgmentVersion ? { judgmentVersion: value.judgmentVersion } : {}),
    ...(value.judgmentPolicyVersion ? { judgmentPolicyVersion: value.judgmentPolicyVersion } : {}),
    ...(value.provenance ? { provenance: value.provenance } : {}),
    ...(value.policyCheck ? { policyCheck: value.policyCheck } : {}) };
}

async function runCodex(prompt, schema, signal, config) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hr-review-"));
  try {
    const schemaPath = path.join(dir, "schema.json");
    const output = path.join(dir, "output.json");
    await fs.writeFile(schemaPath, JSON.stringify(schema), { mode: 0o600 });
    await new Promise((resolve, reject) => {
      const child = spawn("codex", ["exec", "--ephemeral", "--ignore-user-config", "--sandbox", "read-only",
        "--skip-git-repo-check", ...(config.model ? ["--model", config.model] : []), ...(config.reasoning !== "default" ? ["-c", "model_reasoning_effort=" + JSON.stringify(config.reasoning)] : []), "--cd", dir, "--output-schema", schemaPath, "-o", output, "-"],
      { stdio: ["pipe", "ignore", "ignore"], signal, timeout: 120000 });
      child.once("error", reject);
      child.once("close", code => code === 0 ? resolve() : reject(new Error("Reviewer process failed")));
      child.stdin.on("error", () => {});
      child.stdin.end(prompt);
    });
    return JSON.parse(await fs.readFile(output, "utf8"));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function runProvider(prompt, schema, signal, config, instructions = policy, custom = "", testSession, capacity = checkLocalCapacity) {
  if (config.provider !== "lmstudio") await capacity(config, signal);
  if (config.provider === "system-one") return runSystemOne(prompt, config, signal, custom, { testSession });
  if (config.provider === "codex") return runCodex(instructions + "\nDATA:\n" + prompt, schema, signal, config);
  const key = reviewerCredential(config);
  if (config.provider === "lmstudio") return runLmStudioReview(prompt, schema, signal, config, instructions, undefined, testSession, capacity);
  if (config.provider === "compatible") return runCompatibleReview(prompt, schema, signal, config, key, instructions);
  const { chat } = await import("@tanstack/ai");
  const model = config.model;
  let adapter;
  switch (config.provider) {
    case "openai": adapter = (await import("@tanstack/ai-openai")).createOpenaiChat(model, key, { maxRetries: 0 }); break;
    case "anthropic": adapter = (await import("@tanstack/ai-anthropic")).createAnthropicChat(model, key, { maxRetries: 0 }); break;
    case "openrouter": adapter = (await import("@tanstack/ai-openrouter")).createOpenRouterText(model, key); break;
    case "gemini": adapter = (await import("@tanstack/ai-gemini")).createGeminiChat(model, key); break;
    case "ollama": adapter = (await import("@tanstack/ai-ollama")).createOllamaChat(model, config.baseUrl); break;
  }
  const abortController = new AbortController();
  const abort = () => abortController.abort(signal.reason);
  if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  try {
    return await chat({ adapter, threadId: randomUUID(), systemPrompts: [instructions], messages: [{ role: "user", content: prompt }], outputSchema: schema, stream: false, abortController,
      middleware: [{ name: "human-review-tracing", onFinish: (_ctx, info) => recordTraceUsage(info.usage?.promptTokens, info.usage?.completionTokens, info.usage?.totalTokens) }],
      ...(config.provider === "openai" ? { modelOptions: { store: false } } : {}),
      ...(config.provider === "ollama" && testSession?.ollamaWasLoaded === false ? { modelOptions: { keep_alive: 0 } } : {}),
      ...(config.reasoning !== "default" ? { reasoning: config.reasoning } : {}) });
  } finally { signal.removeEventListener("abort", abort); }
}

async function reviewWithCleanup(config, signal, context, run) {
  return withLocalRuntime(config, signal, async () => {
    const session = { unloadAfterTest: true };
    try {
      await prepareModelTest(config, session, signal);
      session.started = true;
      return await withReviewRetry(() => run(session), config, signal, context);
    } finally {
      await finishModelTest(config, session, context);
    }
  });
}

export async function runReview(prompt, configuration = defaultReviewer, signal = AbortSignal.timeout(REVIEW_TIMEOUT_MS), { capacity = checkLocalCapacity } = {}) {
  const config = normalizeReviewer(configuration);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(REVIEW_TIMEOUT_MS)]);
  const context = { operation: "review", diagnosticId: randomUUID() };
  return withReviewSpan("review", config, context, bounded, async () => {
    const result = await reviewWithCleanup(config, bounded, context,
      async session => validateReview(await runProvider(prompt, reviewSchema, bounded, config, policy, "", session, capacity)));
    recordTraceReviewResult(result.value);
    return result.value;
  });
}

export async function checkReviewerConnection(configuration, cancellation, { unloadAfterTest = true, capacity = checkLocalCapacity } = {}) {
  if (typeof unloadAfterTest !== "boolean") throw new TypeError("Invalid unloadAfterTest");
  const config = normalizeReviewer(configuration);
  const deadline = AbortSignal.timeout(REVIEW_TIMEOUT_MS);
  const signal = cancellation ? AbortSignal.any([cancellation, deadline]) : deadline;
  const diagnosticId = randomUUID();
  const context = { operation: "connection-test", diagnosticId };
  return withReviewSpan("connection-test", config, context, signal, async () => {
    try {
      return await withLocalRuntime(config, signal, async () => {
        const session = { unloadAfterTest };
        let result, cleanup;
        try { result = await testReviewer(config, signal, context, session, capacity); }
        finally { cleanup = await finishModelTest(config, session, context); }
        if (!result.ok) recordTraceFailure({ code: result.structuredOutput?.code ?? result.connectivity?.code }, signal);
        return { ...result, cleanup };
      });
    } catch (error) {
      const failure = reviewFailure(error, signal);
      recordTraceFailure(failure, signal);
      return { ok: false, connectivity: { status: "failed", code: failure.code, detail: failure.message },
        structuredOutput: { status: "skipped" }, error: failure.message, diagnosticId };
    }
  });
}

async function testReviewer(config, signal, context, session, capacity) {
  const { diagnosticId } = context;
  const started = Date.now();
  let connectivity;
  try {
    const key = reviewerCredential(config);
    connectivity = config.provider === "lmstudio" ? await probeLmStudio(config, signal) : await probeReviewer(config, key, signal);
    await logReview(config, { ...context, stage: "connectivity", status: connectivity.status, durationMs: Date.now() - started });
  } catch (error) {
    const failure = reviewFailure(error, signal);
    connectivity = { status: "failed", code: failure.code, detail: failure.message };
    await logReview(config, { ...context, stage: "connectivity", status: "failed", code: failure.code, httpStatus: failure.status, durationMs: Date.now() - started });
    return { ok: false, connectivity, structuredOutput: { status: "skipped" }, error: failure.message, diagnosticId };
  }
  const prompt = config.provider === "system-one" ? JSON.stringify({
    submission: "Synthetic connectivity check: repair a failing parser test.", existing: [], proposals: [], conversations: [], contextTruncated: false,
  }) : 'Synthetic connectivity check only. No real project data is present. Return this JSON: {"verdict":"uncertain","confidence":0,"summary":"Synthetic check","checks":{"intent":"unknown","unfinished":"unknown","actionable":"unknown","unique":"unknown"}}';
  try {
    if (session.unloadAfterTest) await prepareModelTest(config, session, signal);
    session.started = true;
    const result = await withReviewRetry(async () => validateReview(await runProvider(prompt, reviewSchema, signal, config, policy, "", session.unloadAfterTest ? session : undefined, capacity)), config, signal, context);
    if (connectivity.status === "not-tested") connectivity = { status: "passed", detail: "Connection verified by successful inference." };
    return { ok: true, connectivity, structuredOutput: { status: "passed", attempts: result.attempts }, durationMs: Date.now() - started, diagnosticId };
  } catch (error) {
    const failure = reviewFailure(error, signal);
    return { ok: false, connectivity, structuredOutput: { status: failure.code === "RESOURCE_BUSY" ? "skipped" : "failed", code: failure.code, detail: failure.message, attempts: error.attempts }, durationMs: Date.now() - started, error: failure.message, diagnosticId };
  }
}

export function buildReviewContext(queue, item) {
  const source = item.sourceId ? [...queue.store.list(item.sourceScope), ...queue.store.listReports(item.sourceScope)].find(note => note.id === item.sourceId) : null;
  const notes = [...queue.store.list(item.scope), ...queue.store.listReports(item.scope)]
    .filter(note => note.status === "pending" && note.id !== item.sourceId).map(({ id, text }) => ({ id, text }));
  const proposals = queue.list().slice(0, queue.list().findIndex(other => other.id === item.id)).filter(other => other.scope === item.scope &&
    ["queued", "awaiting-human", "revising"].includes(other.state)).map(({ id, text }) => ({ id, text }));
  const conversations = queue.list().filter(other => other.kind === "message" && other.scope === item.scope && other.state === "published")
    .map(({ id, message, events }) => ({ id, message, events: (events || []).map(({ action, questionId }) => ({ action, questionId })) }));
  return JSON.stringify({ scope: item.scope, kind: item.kind || "note", revision: item.revision, submission: item.text, message: item.message, source, existing: notes.slice(0, 100),
    proposals: proposals.slice(0, 100), conversations: conversations.slice(-50), contextTruncated: notes.length > 100 || proposals.length > 100 || conversations.length > 50 });
}

export function createReviewer(queue, { run = runProvider, retryMs = 10000, capacity = checkLocalCapacity } = {}) {
  let active = false;
  let closed = false;
  let controller, activeReviewerVersion;
  let retryTimer, waiting = null;
  function clearWait() {
    clearTimeout(retryTimer);
    retryTimer = undefined;
    waiting = null;
  }
  function deferForResources(item, config, failure) {
    waiting = { submissionId: item.id, reason: failure.message, resources: failure.resources,
      retryAt: new Date(Date.now() + retryMs).toISOString() };
    void logReview(config, { operation: "submission-review", submissionId: item.id,
      revision: item.revision, stage: "resource-guard", status: "waiting", code: failure.code, resources: failure.resources });
    retryTimer = setTimeout(() => {
      clearWait();
      kick();
    }, retryMs);
    retryTimer.unref();
  }
  async function drain() {
    if (active || closed || waiting) return;
    active = true;
    try {
      while (!closed) {
        const item = queue.list().find(value => value.state === "queued");
        if (!item) break;
        if (!queue.settings.reviewerEnabled) { queue.deferReview(item.id, item.revision); continue; }
        controller = new AbortController();
        const { policyVersion, policy: custom, reviewer: config, reviewerVersion } = queue.settings;
        activeReviewerVersion = reviewerVersion;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(REVIEW_TIMEOUT_MS)]);
        const context = { operation: "submission-review", diagnosticId: randomUUID(), submissionId: item.id,
          revision: item.revision, reviewRound: item.reviewRound ?? 0, policyVersion, reviewerVersion };
        const shouldContinue = await withReviewSpan("submission-review", config, context, signal, async () => {
          try {
            const data = JSON.parse(buildReviewContext(queue, item));
            const instructions = policy + "\nUser policy:\n" + custom +
              "\nReturn a structured verdict. If context is truncated, uniqueness is unknown.";
            const { value } = await reviewWithCleanup(config, signal, context,
              async session => validateReview(await run(JSON.stringify(data), reviewSchema, signal, config, instructions, custom, session, capacity)));
            if (data.contextTruncated && value.checks.unique !== "fail") {
              value.checks.unique = "unknown";
              if (value.verdict === "approve") { value.verdict = "uncertain"; value.confidence = 0; }
            }
            if (!closed && queue.settings.policyVersion === policyVersion && queue.settings.reviewerVersion === reviewerVersion) {
              const recorded = queue.recordReview(item.id, item.revision, value);
              recordTraceReviewResult(recorded.review ?? value);
              recordTraceDisposition(recorded.state);
            } else recordTraceOutcome("discarded");
            return true;
          } catch (error) {
            const failure = reviewFailure(error);
            recordTraceFailure(failure, signal);
            if (closed) return false;
            if (queue.settings.reviewerVersion !== reviewerVersion || queue.settings.policyVersion !== policyVersion) {
              recordTraceOutcome("discarded");
              return true;
            }
            if (failure.code === "RESOURCE_BUSY" && isLocalReviewer(config)) {
              deferForResources(item, config, failure);
              recordTraceDisposition("queued");
              return false;
            }
            const recorded = queue.recordReview(item.id, item.revision, { verdict: "uncertain", confidence: 0,
              summary: failure.message + " No automatic decision was made.", failureCode: failure.code });
            recordTraceReviewResult(recorded.review);
            recordTraceDisposition(recorded.state);
            return true;
          }
        });
        if (!shouldContinue) break;
      }
    } finally { active = false; }
  }
  function kick() {
    if (closed) return;
    if (activeReviewerVersion !== queue.settings.reviewerVersion) {
      controller?.abort();
      clearWait();
    }
    if (!queue.settings.reviewerEnabled) {
      controller?.abort();
      clearWait();
      for (const item of queue.list()) if (item.state === "queued") queue.deferReview(item.id, item.revision);
    }
    void drain().catch(error => console.error("Admission review failed:", error.message));
  }
  return {
    kick,
    resourceWait: () => waiting,
    busy: () => active || Boolean(waiting),
    close() { closed = true; clearWait(); controller?.abort(); },
  };
}
