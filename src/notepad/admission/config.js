export const defaultReviewer = Object.freeze({ provider: "system-one", model: "default", baseUrl: "", reasoning: "default" });

const keys = Object.freeze({
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  gemini: "GEMINI_API_KEY",
  compatible: "HUMAN_REVIEW_COMPATIBLE_API_KEY",
});
const providers = new Set(["system-one", "codex", "openai", "anthropic", "openrouter", "gemini", "ollama", "compatible", "lmstudio"]);

export function normalizeReviewer(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Invalid reviewer configuration");
  if (Object.keys(input).some(key => !Object.hasOwn(defaultReviewer, key))) throw new TypeError("Unknown reviewer setting");
  const config = { ...defaultReviewer, model: "", ...input };
  if (!providers.has(config.provider)) throw new TypeError("Unknown reviewer provider");
  if (typeof config.model !== "string" || config.model.length > 200 || /[\r\n\0]/.test(config.model)) throw new TypeError("Invalid reviewer model");
  config.model = config.model.trim();
  if (config.provider === "system-one") {
    config.model ||= "default";
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(config.model)) throw new TypeError("Invalid local System One profile");
    if (config.baseUrl) throw new TypeError("Local System One endpoints come from jev-droid profiles");
  }
  if (!config.model && config.provider !== "codex") throw new TypeError("A model is required for this provider");
  if (!["default", "low", "medium", "high"].includes(config.reasoning)) throw new TypeError("Invalid reasoning effort");
  if (!["codex", "openai", "anthropic", "openrouter", "gemini"].includes(config.provider)) config.reasoning = "default";
  if (typeof config.baseUrl !== "string" || config.baseUrl.length > 500) throw new TypeError("Invalid endpoint");
  if (config.provider === "lmstudio") {
    let url;
    try { url = new URL(config.baseUrl || "ws://127.0.0.1:1234"); }
    catch { throw new TypeError("Enter a valid LM Studio endpoint"); }
    if (url.username || url.password || url.search || url.hash) throw new TypeError("Endpoint must not contain credentials, query or fragment");
    if (url.protocol === "http:") url.protocol = "ws:";
    if (url.protocol === "https:") url.protocol = "wss:";
    if (url.protocol !== "wss:" && !(url.protocol === "ws:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) throw new TypeError("LM Studio endpoint must use WSS or loopback WS");
    if (!["/", "/v1", "/v1/"].includes(url.pathname)) throw new TypeError("Use the LM Studio server root, not an API path");
    config.baseUrl = url.origin;
  } else if (["ollama", "compatible"].includes(config.provider)) {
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
