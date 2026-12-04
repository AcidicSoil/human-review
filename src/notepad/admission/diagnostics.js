import fs from "node:fs/promises";
import path from "node:path";
import { ResourceBusyError } from "./resource-guard.js";
import { stateDir } from "../../paths.js";
import { activeReviewTraceId, recordTraceStage, recordTraceReviewResult, withReviewSpan } from "./tracing.js";

export const REVIEW_TIMEOUT_MS = 120000;
const LOG_LIMIT = 1024 * 1024;
const messages = {
  EMPTY_OUTPUT: "Model returned no final answer (possibly reasoning only).",
  INCOMPLETE_JSON: "Model returned incomplete or truncated JSON.",
  INVALID_OUTPUT: "Model returned JSON that did not match the review schema.",
  TIMEOUT: "Reviewer exceeded the 120-second deadline.",
  CONNECTION: "Could not connect to the reviewer endpoint.",
  CREDENTIAL: "Reviewer credentials are missing or rejected.",
  MODEL_NOT_FOUND: "The configured model is not advertised by the endpoint.",
  RATE_LIMIT: "Provider rate limit reached.",
  PROVIDER_ERROR: "Provider returned a server error.",
  HTTP_ERROR: "Provider rejected the request.",
  UNKNOWN: "Reviewer failed before producing a valid verdict.",
};

export class ReviewerError extends Error {
  constructor(code, status) {
    super(messages[code] + (status ? " HTTP " + status + "." : ""));
    this.code = code;
    this.status = status;
  }
}

export function httpFailure(status) {
  return new ReviewerError(status === 401 || status === 403 ? "CREDENTIAL"
    : status === 429 ? "RATE_LIMIT" : status >= 500 ? "PROVIDER_ERROR" : "HTTP_ERROR", status);
}

export function reviewFailure(error, signal) {
  if (signal?.aborted || ["AbortError", "TimeoutError"].includes(error?.name)) return new ReviewerError("TIMEOUT");
  if (error instanceof ReviewerError || error instanceof ResourceBusyError) return error;
  const message = String(error?.message || "");
  if (/out of (?:gpu |video |device |system )?memory|insufficient (?:gpu |video |device |system )?memory|cuda.*(?:allocation|alloc).*fail|(?:failed|unable) to allocate (?:gpu |device |cuda )?memory|memory (?:limit|guardrail)/i.test(message))
    return new ResourceBusyError("Provider reported insufficient memory; waiting for resources.");
  if (Number.isInteger(error?.status)) return httpFailure(error.status);
  if (/local system one model identity mismatch/i.test(message)) return new ReviewerError("MODEL_NOT_FOUND");
  if (/credential|api key/i.test(message)) return new ReviewerError("CREDENTIAL");
  if (/finalization produced no result|empty (response|output)|no (result|content)/i.test(message)) return new ReviewerError("EMPTY_OUTPUT");
  if (/JSON|parse|truncat/i.test(message)) return new ReviewerError("INCOMPLETE_JSON");
  if (/structured|schema|verdict|invalid.*output|invalid system one (?:answer|submission state)|system one response model changed/i.test(message)) return new ReviewerError("INVALID_OUTPUT");
  if (/fetch failed|connection|ECONN|ENOTFOUND|network/i.test(message)) return new ReviewerError("CONNECTION");
  return new ReviewerError("UNKNOWN");
}

let writes = Promise.resolve();
export function logReview(config, event) {
  recordTraceStage(event);
  const traceId = activeReviewTraceId();
  const record = { at: new Date().toISOString(), provider: config.provider, model: config.model, ...event, ...(traceId ? { traceId } : {}) };
  const file = path.join(stateDir(), "reviewer-diagnostics.jsonl");
  const write = writes.then(async () => {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const size = await fs.stat(file).then(stat => stat.size, error => {
      if (error.code === "ENOENT") return 0;
      throw error;
    });
    if (size >= LOG_LIMIT) await fs.rename(file, file + ".1");
    await fs.appendFile(file, JSON.stringify(record) + "\n", { mode: 0o600 });
  });
  writes = write.catch(error => console.warn("Reviewer diagnostics write failed:", error.code || error.name));
  return writes;
}

const retryable = new Set(["EMPTY_OUTPUT", "INCOMPLETE_JSON", "INVALID_OUTPUT", "CONNECTION", "RATE_LIMIT", "PROVIDER_ERROR"]);
export async function withReviewRetry(operation, config, signal, context) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const started = Date.now();
    try {
      signal.throwIfAborted();
      const value = await withReviewSpan("review-attempt", config, { ...context, attempt }, signal, async () => {
        const result = await operation();
        signal.throwIfAborted();
        recordTraceReviewResult(result);
        return result;
      });
      await logReview(config, { ...context, stage: "structured-output", attempt, status: "passed", durationMs: Date.now() - started });
      return { value, attempts: attempt };
    } catch (error) {
      const failure = reviewFailure(error, signal);
      await logReview(config, { ...context, stage: "structured-output", attempt, status: failure.code === "RESOURCE_BUSY" ? "waiting" : "failed", code: failure.code, resources: failure.resources, httpStatus: failure.status, durationMs: Date.now() - started });
      failure.attempts = attempt;
      if (attempt === 2 || signal.aborted || !retryable.has(failure.code)) throw failure;
    }
  }
}
