import { ReviewerError, httpFailure } from "./diagnostics.js";
import { recordTraceUsage } from "./tracing.js";

async function requestJson(url, options) {
  const response = await fetch(url, { ...options, redirect: "error" });
  if (!response.ok) throw httpFailure(response.status);
  try { return await response.json(); }
  catch { throw new ReviewerError("INCOMPLETE_JSON"); }
}

export async function probeReviewer(config, key, signal) {
  if (!["compatible", "ollama"].includes(config.provider)) return { status: "not-tested", detail: "Endpoint is verified by the inference request." };
  const ollama = config.provider === "ollama";
  const url = config.baseUrl + (ollama ? "/api/tags" : "/models");
  const headers = key ? { authorization: "Bearer " + key } : {};
  try {
    const data = await requestJson(url, { headers, signal });
    const models = ollama ? data.models?.map(model => model.name || model.model) : data.data?.map(model => model.id);
    if (!Array.isArray(models)) return { status: "not-tested", detail: "Endpoint responded without a model inventory." };
    if (!models.includes(config.model) && !(ollama && models.includes(config.model + ":latest"))) throw new ReviewerError("MODEL_NOT_FOUND");
    return { status: "passed", detail: "Endpoint reachable; configured model found." };
  } catch (error) {
    if ([404, 405].includes(error.status)) return { status: "not-tested", detail: "Provider does not expose a model inventory; testing inference directly." };
    throw error;
  }
}

export async function runCompatibleReview(prompt, schema, signal, config, key, instructions) {
  const data = await requestJson(config.baseUrl + "/chat/completions", {
    method: "POST", signal,
    headers: { "content-type": "application/json", authorization: "Bearer " + key },
    body: JSON.stringify({
      model: config.model, stream: false,
      messages: [{ role: "system", content: instructions + "\nReturn only the final JSON object matching the supplied schema." }, { role: "user", content: prompt }],
      response_format: { type: "json_schema", json_schema: { name: "review_verdict", strict: true, schema } },
    }),
  });
  recordTraceUsage(data.usage?.prompt_tokens, data.usage?.completion_tokens, data.usage?.total_tokens);
  const choice = data.choices?.[0];
  const content = choice?.message?.content;
  if (choice?.finish_reason === "length") throw new ReviewerError("INCOMPLETE_JSON");
  if (typeof content !== "string" || !content.trim()) throw new ReviewerError("EMPTY_OUTPUT");
  try { return JSON.parse(content); }
  catch { throw new ReviewerError("INCOMPLETE_JSON"); }
}
