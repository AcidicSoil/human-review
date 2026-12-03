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

export function runLmStudioReview(prompt, schema, signal, config, instructions, create = createLmStudioClient) {
  return withClient(config, signal, async client => {
    const model = await client.llm.model(config.model, { signal });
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
