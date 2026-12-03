import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hr-web-assets-"));
process.env.HUMAN_REVIEW_STATE_DIR = tmp;
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
const { start } = await import("../../src/server.js");

test("approved brand assets are served by namespaced static URLs", async t => {
  const server = await start(0);
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  for (const theme of ["light", "dark"]) {
    const route = "/hr-brand/" + theme + "/favicon-32x32.png";
    const response = await fetch(base + route);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync("assets/web/" + theme + "/favicon-32x32.png"));
  }
  const opened = await fetch(base + "/api/notepad/open?scope=brand-test", {
    headers: { "x-human-review-token": server.token },
  }).then(r => r.json());
  const html = await fetch(base + opened.path).then(r => r.text());
  assert.match(html, /rel="icon"[^>]+\/hr-brand\/light\/favicon-32x32.png/);
  const chrome = fs.readFileSync("src/browser-runtime/chrome.html", "utf8");
  assert.match(chrome, /rel="icon"[^>]+\/hr-brand\/dark\/favicon-32x32.png/);
  const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
  assert.ok(pkg.files.includes("assets/web"));
});
