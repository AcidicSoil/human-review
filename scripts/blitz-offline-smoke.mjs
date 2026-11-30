import { once } from "node:events";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";

const root = process.env.BLITZ_FIXTURE_ROOT;
assert.ok(root && root === process.env.HOME);
process.env.HUMAN_REVIEW_STATE_DIR = join(root, "state");
const { createServer } = await import("../src/server.js");
const app = createServer();
try {
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  const file = join(root, "environment.json");
  const values = {
    baseUrl: "http://127.0.0.1:" + app.server.address().port,
    target: encodeURIComponent(join(root, "fixture.md")),
    token: app.token,
  };
  await writeFile(file, JSON.stringify({ values: Object.entries(values).map(([key, value]) => ({ key, value, enabled: true })) }), { mode: 0o600 });
  const { stdout } = await promisify(execFile)("python3", ["scripts/blitz-verify.py", "verify", "api/collections/smoke.json", "--env", file], { timeout: 30000 });
  assert.equal(JSON.parse(stdout).assertions, 4);
  process.stdout.write(stdout);
} finally {
  app.dispose();
  app.server.closeAllConnections();
}
