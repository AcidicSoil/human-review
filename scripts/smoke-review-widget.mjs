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
await fs.writeFile(path.join(state, "widget-smoke.fixture"), "isolated native UI fixture");
const { start } = await import("../src/server.js");
const server = await start(0, { reviewRunner: async () => ({ verdict: "uncertain", confidence: 0.5, summary: "Synthetic widget smoke", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "pass" } }) });
const win = async value => wsl ? (await exec("wslpath", ["-w", value])).stdout.trim() : value;
try {
  const project = fileURLToPath(new URL("../src/notepad/admission/desktop/ReviewWidget.csproj", import.meta.url));
  const output = path.join(state, "build");
  const dotnet = wsl ? "dotnet.exe" : "dotnet";
  await exec(dotnet, ["build", await win(project), "--nologo", "--configuration", "Release", "--output", await win(output)], { timeout: 120000 });
  const dll = path.join(output, "ReviewWidget.dll");
  const base = "http://127.0.0.1:" + server.port;
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" };
  const configured = await fetch(base + "/api/notepad/admission/settings", { method: "PATCH", headers, body: JSON.stringify({ reviewerEnabled: false, visibility: "pending", alwaysOnTop: true, notifications: true, badge: true, theme: "light", position: "bottom-right" }) });
  if (!configured.ok) throw new Error("Could not configure isolated widget");
  const response = await fetch(base + "/api/notepad?scope=widget-smoke", {
    method: "POST", headers: { "x-human-review-token": server.token, "content-type": "application/json" },
    body: JSON.stringify({ text: "Synthetic test submission" }),
  });
  if (response.status !== 202) throw new Error("Submission was not queued");
  const stream = await fetch(base + "/api/notepad/window/connect?scope=widget-smoke", { headers });
  if (!stream.ok) throw new Error("Could not register isolated Notepad");
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let messages = "";
  const read = async () => {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      messages += decoder.decode(value, { stream: true });
    }
  };
  const reading = read();
  const resultFile = path.join(state, "ui-smoke.json");
  try {
    await exec(dotnet, [await win(dll), await win(path.join(state, "server.json")), "widget-smoke", "--ui-smoke", await win(resultFile)], { timeout: 90000 });
    const result = JSON.parse(await fs.readFile(resultFile, "utf8"));
    if (!result.ok) throw new Error(result.error);
    if (!messages.includes('"event":"focus"') || !messages.includes('"route":"admission"')) throw new Error("Notepad activation was not delivered");
    console.log("Native Windows WebView2: theme, geometry, topmost, visibility, minimize, notification requests, tray icon, Notepad activation, reevaluation and all three decisions passed.");
  } finally {
    await reader.cancel();
    await reading;
  }
} finally {
  server.dispose();
  await fs.rm(state, { recursive: true, force: true });
}
