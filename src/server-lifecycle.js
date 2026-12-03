import fs from "node:fs";
import path from "node:path";
import { ensureStateDir, stateDir } from "./paths.js";

const MAX_LOG_BYTES = 1024 * 1024;

// Never persist request payloads, error messages, credentials, or model output.
export function logServerLifecycle(event, details = {}) {
  try {
    ensureStateDir();
    const file = path.join(stateDir(), "server-lifecycle.jsonl");
    if (fs.existsSync(file) && fs.statSync(file).size >= MAX_LOG_BYTES) {
      fs.renameSync(file, file + ".1");
    }
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), pid: process.pid, event, ...details }) + "\n", { mode: 0o600 });
  } catch {
    // Diagnostics must never terminate a healthy server.
  }
}

export function idleShutdownMs(value = process.env.HUMAN_REVIEW_IDLE_MS) {
  const ms = Number(value);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}
