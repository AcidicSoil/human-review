import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
const exec = promisify(execFile);
const wsl = process.platform === "linux" && !!process.env.WSL_DISTRO_NAME;
if (process.platform !== "win32" && !wsl) throw new Error("Run on Windows or WSL");
const state = await fs.mkdtemp(path.join(os.tmpdir(), "hr-widget-smoke-"));
process.env.HUMAN_REVIEW_STATE_DIR = state;
const { start } = await import("../src/server.js");
const server = await start(0, { reviewRunner: async () => ({ verdict: "uncertain", confidence: 0.5, summary: "Synthetic widget smoke", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "pass" } }) });
const win = async value => wsl ? (await exec("wslpath", ["-w", value])).stdout.trim() : value;
try {
  const dll = fileURLToPath(new URL("../src/notepad/admission/desktop/bin/Release/net9.0-windows/ReviewWidget.dll", import.meta.url));
  const response = await fetch("http://127.0.0.1:" + server.port + "/api/notepad?scope=widget-smoke", {
    method: "POST", headers: { "x-human-review-token": server.token, "content-type": "application/json" },
    body: JSON.stringify({ text: "Synthetic test submission" }),
  });
  if (response.status !== 202) throw new Error("Submission was not queued");
  await exec(wsl ? "dotnet.exe" : "dotnet", [await win(dll), await win(path.join(state, "server.json")), "widget-smoke", "--smoke"], { timeout: 20000 });
  console.log("Windows client connected to isolated Human Review server and read its review queue.");
} finally {
  server.dispose();
  await fs.rm(state, { recursive: true, force: true });
}
