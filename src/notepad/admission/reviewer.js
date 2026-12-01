import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { normalizeReviewer, reviewerCredential, defaultReviewer } from "./config.js";
import { runSystemOne } from "./system-one.js";

const checks = ["intent", "unfinished", "actionable", "unique"];
const reviewSchema = JSON.parse(await fs.readFile(new URL("./agent/verdict.schema.json", import.meta.url), "utf8"));
const policy = await fs.readFile(new URL("./agent/SKILL.md", import.meta.url), "utf8");

function validateReview(value) {
  if (!value || !["approve", "reject", "uncertain"].includes(value.verdict) ||
      !Number.isFinite(value.confidence) || value.confidence < 0 || value.confidence > 1 ||
      typeof value.summary !== "string" || value.summary.length > 4000 ||
      !checks.every(key => ["pass", "fail", "unknown"].includes(value.checks?.[key]))) {
    throw new Error("Invalid structured reviewer output");
  }
  const evaluated = [...checks.map(key => value.checks[key]), ...(value.policyCheck ? [value.policyCheck] : [])];
  const expected = evaluated.includes("fail") ? "reject"
    : evaluated.every(check => check === "pass") ? "approve" : "uncertain";
  const consistent = value.verdict === expected;
  return { verdict: consistent ? value.verdict : "uncertain", confidence: consistent ? value.confidence : 0,
    summary: consistent ? value.summary : "Inconsistent reviewer verdict. " + value.summary,
    checks: Object.fromEntries(checks.map(key => [key, value.checks[key]])),
    ...(value.judgments ? { judgments: value.judgments } : {}),
    ...(value.decisionModel ? { decisionModel: value.decisionModel } : {}),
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

async function runProvider(prompt, schema, signal, config, instructions = policy, custom = "") {
  if (config.provider === "system-one") return runSystemOne(prompt, config, signal, custom);
  if (config.provider === "codex") return runCodex(instructions + "\nDATA:\n" + prompt, schema, signal, config);
  const { chat } = await import("@tanstack/ai");
  const key = reviewerCredential(config);
  const model = config.model;
  let adapter;
  switch (config.provider) {
    case "openai": adapter = (await import("@tanstack/ai-openai")).createOpenaiChat(model, key, { maxRetries: 0 }); break;
    case "anthropic": adapter = (await import("@tanstack/ai-anthropic")).createAnthropicChat(model, key, { maxRetries: 0 }); break;
    case "openrouter": adapter = (await import("@tanstack/ai-openrouter")).createOpenRouterText(model, key); break;
    case "gemini": adapter = (await import("@tanstack/ai-gemini")).createGeminiChat(model, key); break;
    case "ollama": adapter = (await import("@tanstack/ai-ollama")).createOllamaChat(model, config.baseUrl); break;
    case "compatible": adapter = (await import("@tanstack/ai-openai/compatible")).openaiCompatibleText(model, { baseURL: config.baseUrl, apiKey: key, maxRetries: 0, api: "chat-completions" }); break;
  }
  const abortController = new AbortController();
  const abort = () => abortController.abort(signal.reason);
  if (signal.aborted) abort(); else signal.addEventListener("abort", abort, { once: true });
  try {
    return await chat({ adapter, threadId: randomUUID(), systemPrompts: [instructions], messages: [{ role: "user", content: prompt }], outputSchema: schema, stream: false, abortController,
      ...(config.provider === "openai" ? { modelOptions: { store: false } } : {}),
      ...(config.reasoning !== "default" ? { reasoning: config.reasoning } : {}) });
  } finally { signal.removeEventListener("abort", abort); }
}

export async function runReview(prompt, configuration = defaultReviewer, signal = AbortSignal.timeout(120000)) {
  const config = normalizeReviewer(configuration);
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
  return validateReview(await runProvider(prompt, reviewSchema, bounded, config));
}

export async function checkReviewerConnection(configuration) {
  const config = normalizeReviewer(configuration);
  try {
    reviewerCredential(config);
    await runReview("Synthetic connectivity check only. Return an uncertain verdict with all checks unknown. No real project data is present.", config, AbortSignal.timeout(config.provider === "system-one" ? 120000 : 30000));
    return { ok: true };
  } catch {
    return { ok: false, error: "Provider check failed. Verify server-side credentials, model, endpoint and structured-output support." };
  }
}

function context(queue, item) {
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

export function createReviewer(queue, { run = runProvider } = {}) {
  let active = false;
  let closed = false;
  let controller;
  async function drain() {
    if (active || closed) return;
    active = true;
    try {
      while (!closed) {
        const item = queue.list().find(value => value.state === "queued");
        if (!item) break;
        if (!queue.settings.reviewerEnabled) { queue.deferReview(item.id, item.revision); continue; }
        controller = new AbortController();
        const { policyVersion, policy: custom, reviewer: config, reviewerVersion } = queue.settings;
        try {
          const data = JSON.parse(context(queue, item));
          const instructions = policy + "\nUser policy:\n" + custom +
            "\nReturn a structured verdict. If context is truncated, uniqueness is unknown.";
          const value = validateReview(await run(JSON.stringify(data), reviewSchema,
            AbortSignal.any([controller.signal, AbortSignal.timeout(120000)]), config, instructions, custom));
          if (data.contextTruncated && value.checks.unique !== "fail") {
            value.checks.unique = "unknown";
            if (value.verdict === "approve") { value.verdict = "uncertain"; value.confidence = 0; }
          }
          if (!closed && queue.settings.policyVersion === policyVersion && queue.settings.reviewerVersion === reviewerVersion) queue.recordReview(item.id, item.revision, value);
        } catch {
          if (closed) break;
          if (queue.settings.reviewerVersion !== reviewerVersion || queue.settings.policyVersion !== policyVersion) continue;
          const summary = "Reviewer unavailable or invalid output. No automatic decision was made.";
          queue.recordReview(item.id, item.revision, { verdict: "uncertain", confidence: 0, summary });
        }
      }
    } finally { active = false; }
  }
  return {
    kick() {
      if (closed) return;
      if (!queue.settings.reviewerEnabled) {
        controller?.abort();
        for (const item of queue.list()) if (item.state === "queued") queue.deferReview(item.id, item.revision);
      }
      void drain().catch(error => console.error("Admission review failed:", error.message));
    },
    busy: () => active,
    close() { closed = true; controller?.abort(); },
  };
}
