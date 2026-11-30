export const defaultReviewer = Object.freeze({ provider: "codex", model: "", baseUrl: "", reasoning: "default" });

const keys = Object.freeze({
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  gemini: "GEMINI_API_KEY",
  compatible: "HUMAN_REVIEW_COMPATIBLE_API_KEY",
});
const providers = new Set(["codex", "openai", "anthropic", "openrouter", "gemini", "ollama", "compatible"]);

export function normalizeReviewer(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid reviewer configuration");
  if (Object.keys(input).some(key => !Object.hasOwn(defaultReviewer, key))) throw new TypeError("Unknown reviewer setting");
  const config = { ...defaultReviewer, ...input };
  if (!providers.has(config.provider)) throw new TypeError("Unknown reviewer provider");
  if (typeof config.model !== "string" || config.model.length > 200 || /[\r\n\0]/.test(config.model)) throw new TypeError("Invalid reviewer model");
  config.model = config.model.trim();
  if (!config.model && config.provider !== "codex") throw new TypeError("A model is required for this provider");
  if (!["default", "low", "medium", "high"].includes(config.reasoning)) throw new TypeError("Invalid reasoning effort");
  if (!["codex", "openai", "anthropic", "openrouter", "gemini"].includes(config.provider)) config.reasoning = "default";
  if (typeof config.baseUrl !== "string" || config.baseUrl.length > 500) throw new TypeError("Invalid endpoint");
  if (["ollama", "compatible"].includes(config.provider)) {
    let url;
    try { url = new URL(config.baseUrl || (config.provider === "ollama" ? "http://127.0.0.1:11434" : "")); }
    catch { throw new TypeError("Enter a valid provider endpoint"); }
    if (url.username || url.password || url.search || url.hash) throw new TypeError("Endpoint must not contain credentials, query or fragment");
    if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw new TypeError("Endpoint must use HTTPS or loopback HTTP");
    config.baseUrl = url.href.replace(/\/$/, "");
  } else config.baseUrl = "";
  return config;
}

export function reviewerCredential(config) {
  if (!Object.hasOwn(keys, config.provider)) return undefined;
  const key = process.env[keys[config.provider]];
  if (key) return key;
  if (config.provider === "compatible" && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(config.baseUrl).hostname)) return "local";
  if (config.provider === "gemini" && process.env.GOOGLE_API_KEY) return process.env.GOOGLE_API_KEY;
  throw new Error("Reviewer credential is not configured");
}
