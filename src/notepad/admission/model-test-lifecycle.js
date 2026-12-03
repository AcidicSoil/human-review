import { setTimeout as sleep } from "node:timers/promises";
import { cleanupLmStudioTest } from "./lmstudio.js";
import { cleanupSystemOneTest } from "./local-system-one.js";
import { logReview, reviewFailure, httpFailure } from "./diagnostics.js";

const localProviders = new Set(["lmstudio", "system-one", "ollama", "compatible"]);
export const CLEANUP_TIMEOUT_MS = 15000;
let localTail = Promise.resolve();

// Serialize Human Review's local inference and tests, including retries and cleanup.
export async function withLocalRuntime(config, signal, operation) {
  if (!localProviders.has(config.provider)) return operation();
  const previous = localTail;
  let release, abort;
  const gate = new Promise(resolve => { release = resolve; });
  localTail = previous.then(() => gate);
  try {
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    signal.throwIfAborted();
    await Promise.race([previous, cancelled]);
    signal.throwIfAborted();
    return await operation();
  } finally {
    signal.removeEventListener("abort", abort);
    release();
  }
}

function canonicalOllamaModel(name) {
  return name.split("/").at(-1).includes(":") ? name : name + ":latest";
}

async function ollamaRequest(config, path, signal, body) {
  const response = await fetch(config.baseUrl + path, {
    signal, redirect: "error",
    ...(body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw httpFailure(response.status);
  return response.json();
}

async function loadedOllamaModel(config, signal) {
  const { models } = await ollamaRequest(config, "/api/ps", signal);
  if (!Array.isArray(models)) throw new Error("Invalid Ollama model inventory");
  const target = canonicalOllamaModel(config.model);
  return models.some(model => [model.name, model.model].some(name =>
    typeof name === "string" && canonicalOllamaModel(name) === target));
}

export async function prepareModelTest(config, session, signal) {
  if (config.provider !== "ollama") return;
  try {
    session.ollamaWasLoaded = await loadedOllamaModel(config, signal);
  } catch {
    signal.throwIfAborted();
    session.ollamaInventoryUnavailable = true;
  }
}

async function cleanupOllama(config, session, signal) {
  if (session.ollamaInventoryUnavailable) return { status: "skipped", detail: "Loaded-model inventory unavailable; no shared model was unloaded." };
  if (session.ollamaWasLoaded) return { status: "preserved", detail: "Model was already loaded before the test." };
  if (!await loadedOllamaModel(config, signal)) return { status: "not-loaded", detail: "Model is not loaded after the test (verified)." };
  await ollamaRequest(config, "/api/generate", signal, { model: canonicalOllamaModel(config.model), keep_alive: 0, stream: false });
  while (await loadedOllamaModel(config, signal)) await sleep(200, undefined, { signal });
  return { status: "unloaded", detail: "Test model unloaded; loaded-model inventory verified." };
}

export async function finishModelTest(config, session, context) {
  const started = Date.now();
  const signal = AbortSignal.timeout(CLEANUP_TIMEOUT_MS);
  let result;
  try {
    if (!session.started) result = { status: "not-tested", detail: "No inference was started." };
    else if (session.unloadAfterTest === false && ["lmstudio", "system-one", "ollama"].includes(config.provider)) result = { status: "disabled", detail: "Automatic test cleanup is disabled; the provider retains its normal model lifecycle." };
    else if (config.provider === "lmstudio") result = await cleanupLmStudioTest(config, session, signal);
    else if (config.provider === "system-one") result = await cleanupSystemOneTest(session, signal);
    else if (config.provider === "ollama") result = await cleanupOllama(config, session, signal);
    else result = { status: "not-applicable", detail: "Provider has no supported model-unload operation." };
  } catch (error) {
    const failure = reviewFailure(error, signal);
    result = { status: "failed", code: failure.code, detail: signal.aborted ? "Model cleanup exceeded its 15-second deadline." : "Model cleanup could not be verified. " + failure.message };
  }
  await logReview(config, { ...context, stage: "model-cleanup", status: result.status, code: result.code, durationMs: Date.now() - started });
  return result;
}
