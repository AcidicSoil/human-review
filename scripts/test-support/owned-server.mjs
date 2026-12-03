import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

// Only stop a server proven to own this unique test state directory.
export async function stopOwnedTestServer(directory) {
  let record;
  try {
    record = JSON.parse(fs.readFileSync(path.join(directory, "server.json"), "utf8"));
    if (record.pid === process.pid || Number(fs.readFileSync(path.join(directory, "server.lock"), "utf8")) !== record.pid) return;
  } catch { return; }
  const health = await fetch("http://127.0.0.1:" + record.port + "/health", { signal: AbortSignal.timeout(2000) }).then(response => response.json()).catch(() => null);
  if (health?.pid !== record.pid) return;
  try { process.kill(record.pid, "SIGTERM"); }
  catch (error) { if (error.code !== "ESRCH") throw error; }
  for (let i = 0; i < 100; i++) {
    try {
      if (Number(fs.readFileSync(path.join(directory, "server.lock"), "utf8")) !== record.pid) return;
    } catch { return; }
    await sleep(20);
  }
  throw new Error("Test-owned server did not release its lock");
}
