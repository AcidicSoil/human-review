import { randomUUID } from "node:crypto";
import { LMStudioClient } from "@lmstudio/sdk";
import { ReviewerError } from "./diagnostics.js";

export function createLmStudioClient(config) {
  return new LMStudioClient({
    baseUrl: config.baseUrl,
    ...(process.env.HUMAN_REVIEW_LMSTUDIO_API_TOKEN ? { apiToken: process.env.HUMAN_REVIEW_LMSTUDIO_API_TOKEN } : {}),
  });
}

async function withClient(config, signal, operation, create) {
  signal.throwIfAborted();
  const client = create(config);
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    signal.throwIfAborted();
    return await Promise.race([operation(client), cancelled]);
  } finally {
    signal.removeEventListener("abort", abort);
    await client[Symbol.asyncDispose]();
  }
}

export function listLmStudioModels(config, signal, create = createLmStudioClient) {
  return withClient(config, signal, async client => {
    const [downloaded, loaded] = await Promise.all([
      client.system.listDownloadedModels("llm"), client.llm.listLoaded(),
    ]);
    return [...new Set([...loaded.map(model => model.identifier), ...downloaded.map(model => model.modelKey)])].sort();
  }, create);
}

export async function probeLmStudio(config, signal) {
  const models = await listLmStudioModels(config, signal);
  if (!models.includes(config.model)) throw new ReviewerError("MODEL_NOT_FOUND");
  return { status: "passed", detail: "Native LM Studio SDK connected; configured model found." };
}

async function testModel(client, config, signal, session) {
  const loaded = await client.llm.listLoaded();
  if (!session.lmstudioIdentifier && !session.lmstudioPreserved) {
    const existing = loaded.find(model => model.identifier === config.model || model.modelKey === config.model);
    if (existing) session.lmstudioPreserved = existing.identifier;
    else session.lmstudioIdentifier = "human-review-test-" + randomUUID();
  }
  if (session.lmstudioPreserved) {
    const existing = loaded.find(model => model.identifier === session.lmstudioPreserved);
    if (existing) return existing;
    delete session.lmstudioPreserved;
    session.lmstudioIdentifier = "human-review-test-" + randomUUID();
  }
  signal.throwIfAborted();
  const existing = loaded.find(model => model.identifier === session.lmstudioIdentifier);
  return existing || client.llm.load(config.model, { identifier: session.lmstudioIdentifier, signal, ttl: 60, verbose: false });
}

export async function cleanupLmStudioTest(config, session, signal, create = createLmStudioClient) {
  if (session.lmstudioPreserved) return { status: "preserved", detail: "Model was already loaded before the test." };
  if (!session.lmstudioIdentifier) return { status: "not-loaded", detail: "No test instance was created." };
  return withClient(config, signal, async client => {
    const identifier = session.lmstudioIdentifier;
    const loaded = await client.llm.listLoaded();
    if (!loaded.some(model => model.identifier === identifier)) return { status: "not-loaded", detail: "Test instance is no longer loaded." };
    await client.llm.unload(identifier);
    if ((await client.llm.listLoaded()).some(model => model.identifier === identifier)) throw new Error("Model unload not verified");
    return { status: "unloaded", detail: "Dedicated test instance unloaded and verified." };
  }, create);
}

export function runLmStudioReview(prompt, schema, signal, config, instructions, create = createLmStudioClient, testSession) {
  return withClient(config, signal, async client => {
    const model = testSession ? await testModel(client, config, signal, testSession) : await client.llm.model(config.model, { signal });
    signal.throwIfAborted();
    const result = await model.respond([{ role: "system", content: instructions }, { role: "user", content: prompt }], {
      structured: { type: "json", jsonSchema: schema }, maxTokens: 8192, signal,
    });
    signal.throwIfAborted();
    if (["maxPredictedTokensReached", "contextLengthReached"].includes(result.stats.stopReason)) throw new ReviewerError("INCOMPLETE_JSON");
    if (!["eosFound", "stopStringFound"].includes(result.stats.stopReason)) throw new ReviewerError("INVALID_OUTPUT");
    const content = result.nonReasoningContent;
    if (!content?.trim()) throw new ReviewerError("EMPTY_OUTPUT");
    try { return JSON.parse(content); }
    catch { throw new ReviewerError("INCOMPLETE_JSON"); }
  }, create);
}
