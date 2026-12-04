import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { ROOT_CONTEXT, SpanStatusCode, trace } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { AlwaysOnSampler, BatchSpanProcessor, NodeTracerProvider } from "@opentelemetry/sdk-trace-node";

const projects = new Set(["human-review", "human-review-development"]);
const modes = new Set(["metadata", "diagnostic"]);
const providers = new Set(["system-one", "codex", "openai", "anthropic", "openrouter", "gemini", "ollama", "compatible", "lmstudio"]);
const operations = new Set(["review", "connection-test", "submission-review", "review-evaluation", "review-attempt", "system-one-judgment"]);
const childOperations = new Set(["review-attempt", "system-one-judgment"]);
const evaluationModes = new Set(["synthetic", "history", "labeled"]);
const questionPacks = new Set(["v2", "v3"]);
const criteria = ["intent", "unfinished", "actionable", "unique"];
const judgments = [...criteria.flatMap(key => [key + "_yes", key + "_no"]), "policy_no"];
const verdicts = new Set(["approve", "reject", "uncertain"]);
const checks = new Set(["pass", "fail", "unknown"]);
const outcomes = new Set(["succeeded", "failed", "waiting", "cancelled", "timed-out", "discarded"]);
const dispositions = new Set(["queued", "awaiting-human", "published", "declined", "revising"]);
const stages = new Set(["connectivity", "structured-output", "model-cleanup", "resource-guard", "validation"]);
const stageStatuses = new Set(["passed", "failed", "waiting", "skipped", "not-tested", "preserved", "not-loaded", "unloaded", "disabled", "not-applicable"]);
const failureCodes = new Set(["EMPTY_OUTPUT", "INCOMPLETE_JSON", "INVALID_OUTPUT", "TIMEOUT", "CONNECTION", "CREDENTIAL", "MODEL_NOT_FOUND", "RATE_LIMIT", "PROVIDER_ERROR", "HTTP_ERROR", "UNKNOWN", "RESOURCE_BUSY"]);
const storage = new AsyncLocalStorage();
let initialized = false, provider, captureMode;

const hash = value => typeof value === "string" && value.length <= 1024 && value ? createHash("sha256").update(value).digest("hex") : undefined;
const count = value => Number.isSafeInteger(value) && value >= 0;
const probability = value => Number.isFinite(value) && value >= 0 && value <= 1;
const selected = (set, value) => set.has(value) ? value : undefined;
const defined = attrs => Object.fromEntries(Object.entries(attrs).filter(([, value]) => value !== undefined));
function safely(operation) {
  try { return operation(); } catch { return undefined; }
}

export function loadTraceEndpoint(env) {
  if (env.HUMAN_REVIEW_TRACING_ENABLED !== "true" || !modes.has(env.HUMAN_REVIEW_TRACING_MODE ?? "metadata") ||
      !projects.has(env.HUMAN_REVIEW_TRACING_PROJECT ?? "human-review") ||
      env.OTEL_EXPORTER_OTLP_HEADERS || env.OTEL_EXPORTER_OTLP_TRACES_HEADERS) return undefined;
  return safely(() => {
    const url = new URL(env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT ?? "http://127.0.0.1:6006/v1/traces");
    if (url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname) ||
        url.username || url.password || url.search || url.hash || url.pathname !== "/v1/traces") return undefined;
    return url.href;
  });
}

function tracingProvider() {
  if (initialized) return provider;
  initialized = true;
  const endpoint = loadTraceEndpoint(process.env);
  if (!endpoint) return undefined;
  captureMode = process.env.HUMAN_REVIEW_TRACING_MODE ?? "metadata";
  provider = safely(() => new NodeTracerProvider({
    resource: resourceFromAttributes({
      "service.name": "human-review",
      "openinference.project.name": process.env.HUMAN_REVIEW_TRACING_PROJECT ?? "human-review",
    }),
    sampler: new AlwaysOnSampler(),
    spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter({
      url: endpoint, headers: {}, compression: "none", timeoutMillis: 1000,
    }), { scheduledDelayMillis: 1000, maxQueueSize: 256, maxExportBatchSize: 32, exportTimeoutMillis: 1500 })],
  }));
  return provider;
}

function spanAttributes(name, config, context, mode) {
  const kind = name === "system-one-judgment" ? "DECISION" : name !== "review-attempt" || config.provider === "system-one" ? "CHAIN" : config.provider === "codex" ? "AGENT" : "LLM";
  return defined({
    "openinference.span.kind": kind,
    "human_review.capture_mode": mode,
    "human_review.provider": selected(providers, config.provider),
    "human_review.model_hash": hash(config.model),
    "human_review.diagnostic_hash": hash(context.diagnosticId),
    "human_review.submission_hash": hash(context.submissionId),
    "human_review.revision": count(context.revision) ? context.revision : undefined,
    "human_review.review_round": count(context.reviewRound) ? context.reviewRound : undefined,
    "human_review.reviewer_version": count(context.reviewerVersion) ? context.reviewerVersion : undefined,
    "human_review.policy_version": count(context.policyVersion) ? context.policyVersion : undefined,
    "human_review.attempt": count(context.attempt) ? context.attempt : undefined,
    "human_review.stage_index": count(context.stageIndex) ? context.stageIndex : undefined,
    "human_review.question_count": count(context.questionCount) ? context.questionCount : undefined,
    "human_review.evaluation.mode": selected(evaluationModes, context.evaluationMode),
    "human_review.evaluation.case_hash": hash(context.caseId),
    "human_review.evaluation.question_pack": selected(questionPacks, context.questionPack),
    "human_review.evaluation.expected": context.evaluationMode === "synthetic" ? selected(verdicts, context.expected) : undefined,
  });
}

function traceOutcome(error, signal) {
  if (signal?.aborted) return signal.reason?.name === "TimeoutError" ? "timed-out" : "cancelled";
  if (error?.name === "AbortError") return "cancelled";
  if (error?.name === "TimeoutError" || error?.code === "TIMEOUT") return "timed-out";
  if (error?.code === "RESOURCE_BUSY") return "waiting";
  return "failed";
}

export async function withReviewSpan(name, config, context, signal, execute) {
  const runtime = tracingProvider();
  if (!runtime || !operations.has(name)) return execute();
  const parent = childOperations.has(name) ? storage.getStore() : undefined;
  const mode = captureMode;
  const span = safely(() => runtime.getTracer("human-review").startSpan(name,
    { attributes: spanAttributes(name, config, context, mode) },
    parent ? trace.setSpan(ROOT_CONTEXT, parent.span) : ROOT_CONTEXT));
  if (!span) return execute();
  const current = { span, mode, outcome: null };
  return storage.run(current, async () => {
    try {
      return await execute();
    } catch (error) {
      recordTraceFailure(error, signal);
      throw error;
    } finally {
      safely(() => {
        const outcome = current.outcome ?? (signal?.aborted ? traceOutcome(null, signal) : "succeeded");
        span.setAttribute("human_review.outcome", outcome);
        span.setStatus({ code: ["failed", "timed-out"].includes(outcome) ? SpanStatusCode.ERROR :
          outcome === "succeeded" ? SpanStatusCode.OK : SpanStatusCode.UNSET });
        span.end();
      });
    }
  });
}

export function activeReviewTraceId() {
  return safely(() => storage.getStore()?.span.spanContext().traceId);
}

export function recordTraceOutcome(outcome, code) {
  const current = storage.getStore();
  if (!current || !outcomes.has(outcome)) return;
  current.outcome = outcome;
  safely(() => { if (failureCodes.has(code)) current.span.setAttribute("human_review.failure_code", code); });
}

export function recordTraceFailure(error, signal) {
  recordTraceOutcome(traceOutcome(error, signal), error?.code);
}

export function recordTraceDisposition(state) {
  if (dispositions.has(state)) safely(() => storage.getStore()?.span.setAttribute("human_review.disposition", state));
}

export function recordTraceStage(event) {
  if (!stages.has(event.stage) || !stageStatuses.has(event.status)) return;
  safely(() => storage.getStore()?.span.addEvent(event.stage, defined({
    "human_review.stage.status": event.status,
    "human_review.failure_code": selected(failureCodes, event.code),
    "human_review.duration_ms": count(event.durationMs) ? event.durationMs : undefined,
    "human_review.attempt": count(event.attempt) ? event.attempt : undefined,
    "http.response.status_code": count(event.httpStatus) && event.httpStatus >= 100 && event.httpStatus <= 599 ? event.httpStatus : undefined,
  })));
}

export function recordTraceUsage(prompt, completion, total) {
  safely(() => storage.getStore()?.span.setAttributes(defined({
    "llm.token_count.prompt": count(prompt) ? prompt : undefined,
    "llm.token_count.completion": count(completion) ? completion : undefined,
    "llm.token_count.total": count(total) ? total : undefined,
  })));
}

export function recordTraceJudgments(values, model) {
  const current = storage.getStore();
  if (!current) return;
  safely(() => {
    const identity = hash(model);
    if (identity) current.span.setAttribute("human_review.returned_model_hash", identity);
    if (current.mode === "diagnostic") for (const key of judgments) {
      const value = values?.[key];
      if (probability(value)) current.span.setAttribute("human_review.judgment." + key, value);
    }
  });
}

export function recordTraceReviewResult(value) {
  const current = storage.getStore();
  if (!current || !value) return;
  safely(() => {
    current.span.setAttributes(defined({
      "human_review.verdict": selected(verdicts, value.verdict),
      "human_review.judgment_version": count(value.judgmentVersion) ? value.judgmentVersion : undefined,
      "human_review.judgment_policy_version": count(value.judgmentPolicyVersion) ? value.judgmentPolicyVersion : undefined,
      "human_review.provenance": value.provenance === "unverified" ? "unverified" : undefined,
    }));
    recordTraceJudgments(value.judgments, value.decisionModel);
    if (current.mode !== "diagnostic") return;
    if (probability(value.confidence)) current.span.setAttribute("human_review.reported_score", value.confidence);
    for (const key of criteria) {
      if (checks.has(value.checks?.[key])) current.span.setAttribute("human_review.check." + key, value.checks[key]);
    }
    if (checks.has(value.policyCheck)) current.span.setAttribute("human_review.check.policy", value.policyCheck);
  });
}

export async function flushReviewTracing() {
  if (!provider) return;
  let timer;
  try {
    await Promise.race([provider.forceFlush(), new Promise(resolve => { timer = setTimeout(resolve, 2000); timer.unref(); })]);
  } catch { /* Telemetry is never a review dependency. */ }
  finally { clearTimeout(timer); }
}
