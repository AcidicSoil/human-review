import { mountSubmissionUI } from "../../scripts/test-support/submission-ui.mjs";
import { notepadClient } from "../../scripts/test-support/notepad-client.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { JSDOM } from "jsdom";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-admission-ui-"));
process.env.HUMAN_REVIEW_STATE_DIR = dir;
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
const { start } = await import("../../src/server.js");
const script = fs.readFileSync(new URL("../../src/notepad/admission/client.js", import.meta.url), "utf8");
const html = fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8");
const settle = () => new Promise(resolve => setTimeout(resolve, 30));
const isOpen = (card, selector = ".admission-card-summary") => card.querySelector(selector)?.getAttribute("aria-expanded") === "true";
function setTextarea(win, field, value) {
  Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value").set.call(field, value);
  field.dispatchEvent(new win.Event("input", { bubbles: true }));
}
const waitFor = async predicate => {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail("Timed out waiting for review UI");
};

test("review UI approves real queued data and saves persistent preferences", async t => {
  const server = await start(0, { reviewRunner: async () => ({
    verdict: "uncertain", confidence: 0.6, summary: "Verify original request",
    checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "pass" },
  }) });
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  const endpoint = base + "/api/notepad?scope=ui-admission";
  const request = async (method, url, body) => fetch(url, {
    method, headers: { "x-human-review-token": server.token, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const submitted = await request("POST", endpoint, { text: "Verify deployment approval" });
  assert.equal(submitted.status, 202);
  const { submission } = await submitted.json();
  const dom = new JSDOM(html.replace("__TOKEN__", server.token).replace("__DECISION_TOKEN__", server.humanToken), {
    url: base + "/notepad/test?route=admission", runScripts: "outside-only", pretendToBeVisual: true,
  });
  t.after(() => dom.window.close());
  const win = dom.window;
  win.setInterval = () => 0;
  win.fetch = (url, init) => fetch(new URL(url, base), init);
  mountSubmissionUI(win);
  win.eval(script);
  const doc = win.document;
  await waitFor(async () => { await win.hrAdmission.refresh(); return doc.querySelector(".admission-actions button"); });
  assert.equal(doc.getElementById("admission-count").textContent, "1");
  assert.match(doc.querySelector(".admission-card").textContent, /Verify original request/);
  const card = doc.querySelector(".admission-card");
  assert.equal(card.dataset.slot, "card");
  assert.equal(isOpen(card), false);
  assert.match(card.querySelector(".admission-card-summary").textContent, /Verify deployment approval/);
  assert.equal(card.querySelector(".admission-card-summary .record-identifier"), null);
  assert.equal(card.querySelector(".admission-card-summary .note-short-id")?.title, submission.id);
  assert.equal(card.querySelector(".admission-card-summary .admission-actions"), null);
  const timestamps = [...card.querySelectorAll(".admission-card-summary time")];
  assert.equal(timestamps.length, 2);
  const current = (await (await request("GET", base + "/api/notepad/admission")).json()).submissions.find(item => item.id === submission.id);
  assert.deepEqual(timestamps.map(time => time.dateTime), [current.createdAt, current.updatedAt]);
  assert.match(timestamps[0].textContent, /Created/);
  assert.match(timestamps[1].textContent, /Updated/);
  card.querySelector(".admission-card-summary").click();
  await settle();
  assert.equal(isOpen(card), true);
  assert.equal(card.querySelector(".record-identifier code")?.textContent, submission.id);
  await win.hrAdmission.refresh();
  await settle();
  assert.equal(isOpen(doc.querySelector(".admission-card")), true);
  const search = doc.getElementById("admission-search");
  for (const [query, expected] of [["  " + submission.id.toUpperCase() + "  ", 1], [submission.id.slice(0, 8), 1], ["ui-admission", 1], ["deployment", 1], ["no-match-xyz", 0]]) {
    search.value = query;
    search.dispatchEvent(new win.Event("input"));
    await settle();
    assert.equal(doc.querySelectorAll(".admission-card").length, expected, query);
  }
  search.value = submission.id;
  search.dispatchEvent(new win.Event("input"));
  await settle();
  assert.equal(isOpen(doc.querySelector(".admission-card")), true);
  doc.querySelector(".admission-actions button").click();
  await settle();
  await waitFor(() => doc.getElementById("admission-count").textContent === "0");
  assert.equal((await (await request("GET", endpoint)).json()).notes.length, 1);
  assert.equal(doc.querySelectorAll(".admission-card").length, 0);
  const filter = doc.getElementById("admission-filter");
  filter.value = "history";
  filter.dispatchEvent(new win.Event("change"));
  await settle();
  assert.equal(doc.querySelectorAll(".admission-card").length, 1);
  assert.equal(isOpen(doc.querySelector(".admission-card")), false);
  const historyCard = doc.querySelector(".admission-card");
  historyCard.querySelector(".admission-card-summary").click();
  await settle();
  const modal = doc.getElementById("admission-history-dialog");
  modal.showModal = function () { this.open = true; };
  modal.close = function () { this.open = false; };
  historyCard.querySelector('[data-history-action="delete"]').click();
  await settle();
  assert.equal(modal.open, true);
  assert.match(modal.textContent, /approved note/i);
  assert.match(modal.textContent, new RegExp(submission.id));
  doc.getElementById("admission-history-cancel").click();
  await settle();
  assert.equal(modal.open, false);
  assert.equal((await (await request("GET", endpoint)).json()).notes.length, 1);
  historyCard.querySelector('[data-history-action="delete"]').click();
  await settle();
  doc.getElementById("admission-history-form").dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  await waitFor(() => !doc.querySelector(".admission-card"));
  assert.equal((await (await request("GET", endpoint)).json()).notes.length, 0);
  filter.value = "deleted";
  filter.dispatchEvent(new win.Event("change"));
  await settle();
  assert.equal(doc.querySelectorAll(".admission-card").length, 1);
  const form = doc.getElementById("admission-settings");
  form.elements.visibility.value = "tray";
  form.elements.visibility.dispatchEvent(new win.Event("input", { bubbles: true }));
  await settle();
  form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  await waitFor(() => doc.getElementById("admission-settings-status").textContent === "Saved.");
  const settings = (await (await request("GET", base + "/api/notepad/admission")).json()).settings;
  assert.equal(settings.visibility, "tray");
});

test("widget shares Notepad CSS and persisted light/dark theme", async t => {
  const server = await start(0);
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" };
  const setting = await fetch(base + "/api/notepad/admission/settings", { method: "PATCH", headers, body: JSON.stringify({ theme: "dark" }) });
  assert.equal((await setting.json()).settings.theme, "dark");
  const opened = await (await fetch(base + "/api/notepad/open?scope=theme-test", { headers })).json();
  const widgetUrl = base + opened.path.split("?")[0] + "/widget";
  const page = await fetch(widgetUrl);
  assert.equal(page.status, 200);
  const widgetHtml = await page.text();
  assert.match(widgetHtml, /data-theme="dark"/);
  assert.match(widgetHtml, /href="\/notepad.css"/);
  assert.match(widgetHtml, /href="\/notepad-uiable.css"/);
  assert.match(widgetHtml, /src="\/notepad-model-picker.js"/);
  assert.doesNotMatch(widgetHtml, /webawesome|wa-outlined|wa-plain/);
  assert.equal((await fetch(base + "/notepad-uiable.css")).status, 200);
  assert.equal((await fetch(base + "/notepad-model-picker.js")).status, 200);
  assert.match(widgetHtml, /src="\/notepad-admission.js"/);
  const dom = new JSDOM(widgetHtml, { url: widgetUrl, runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  dom.window.fetch = (url, init) => fetch(new URL(url, base), init);
  dom.window.setInterval = () => 0;
  mountSubmissionUI(dom.window);
  dom.window.eval(script);
  await waitFor(() => dom.window.document.querySelector("#admission-list .empty"));
  assert.equal(dom.window.document.documentElement.dataset.theme, "dark");
  await fetch(base + "/api/notepad/admission/settings", { method: "PATCH", headers, body: JSON.stringify({ theme: "light" }) });
  await dom.window.hrAdmission.refresh();
  assert.equal(dom.window.document.documentElement.dataset.theme, "light");
});

test("Notepad appearance control updates the shared widget theme", async t => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "hr-theme-migration-"));
  process.env.HUMAN_REVIEW_STATE_DIR = fresh;
  const server = await start(0);
  t.after(() => { server.dispose(); process.env.HUMAN_REVIEW_STATE_DIR = dir; fs.rmSync(fresh, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.port;
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken };
  const opened = await (await fetch(base + "/api/notepad/open?scope=appearance-test", { headers })).json();
  const page = base + opened.path;
  const dom = new JSDOM(await (await fetch(page)).text(), { url: page, runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const win = dom.window;
  win.setInterval = () => 0;
  win.fetch = (url, init) => fetch(new URL(url, base), init);
  win.localStorage.setItem("human-review-notepad.ui", JSON.stringify({ theme: "dark" }));
  mountSubmissionUI(win);
  win.eval(script);
  let themeWrite;
  const setTheme = win.hrAdmission.setTheme;
  win.hrAdmission.setTheme = theme => (themeWrite = setTheme(theme));
  win.eval(notepadClient);
  const getTheme = async () => (await (await fetch(base + "/api/notepad/admission", { headers })).json()).settings.theme;
  await waitFor(async () => await getTheme() === "dark");
  await themeWrite;
  const select = win.document.getElementById("notepad-theme");
  select.value = "light";
  select.dispatchEvent(new win.Event("change"));
  await settle();
  await waitFor(async () => await getTheme() === "light");
  await themeWrite;
  await win.hrAdmission.refresh();
  const widgetUrl = base + opened.path.split("?")[0] + "/widget";
  assert.match(await (await fetch(widgetUrl)).text(), /data-theme="light"/);
});

test("Notepad settings persist only reviewer configuration, not regeneration", async t => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "hr-reviewer-ui-"));
  process.env.HUMAN_REVIEW_STATE_DIR = fresh;
  const server = await start(0);
  t.after(() => { server.dispose(); process.env.HUMAN_REVIEW_STATE_DIR = dir; fs.rmSync(fresh, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.port;
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" };
  const dom = new JSDOM(html.replace("__TOKEN__", server.token).replace("__DECISION_TOKEN__", server.humanToken), { url: base, runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const win = dom.window;
  win.setInterval = () => 0;
  win.fetch = (url, init) => fetch(new URL(url, base), init);
  mountSubmissionUI(win);
  win.eval(script);
  const form = win.document.getElementById("reviewer-settings");
  assert.ok(form.closest("#settings-notepad"));
  const getSettings = async () => (await (await fetch(base + "/api/notepad/admission", { headers })).json()).settings;
  await waitFor(() => win.document.getElementById("admission-policy-version").textContent.length > 0);
  form.elements.provider.value = "ollama";
  form.elements.provider.dispatchEvent(new win.Event("change"));
  await settle();
  assert.equal(form.elements.baseUrl.value, "http://127.0.0.1:11434");
  form.elements.model.value = "local-review-model";
  form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  await waitFor(() => win.document.getElementById("reviewer-settings-status").textContent === "Reviewer saved.");
  assert.deepEqual((await getSettings()).reviewer, { provider: "ollama", model: "local-review-model", baseUrl: "http://127.0.0.1:11434", reasoning: "default" });
  const unauthorized = await fetch(base + "/api/notepad/admission/reviewer/test", { method: "POST", headers: { "x-human-review-token": server.token, "content-type": "application/json" }, body: "{}" });
  assert.equal(unauthorized.status, 403);
});

test("reviewer switch persists manual-only admission and retains provider selection", async t => {
  const fresh = fs.mkdtempSync(path.join(os.tmpdir(), "hr-reviewer-toggle-"));
  process.env.HUMAN_REVIEW_STATE_DIR = fresh;
  let calls = 0;
  const server = await start(0, { reviewRunner: async () => {
    calls++;
    return { verdict: "uncertain", confidence: 0.5, summary: "Review", checks: { intent: "unknown", unfinished: "unknown", actionable: "unknown", unique: "unknown" } };
  } });
  t.after(() => { server.dispose(); process.env.HUMAN_REVIEW_STATE_DIR = dir; fs.rmSync(fresh, { recursive: true, force: true }); });
  const base = "http://127.0.0.1:" + server.port;
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" };
  const call = async (url, method = "GET", body) => (await fetch(base + url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
  const configuration = { provider: "codex", model: "", baseUrl: "", reasoning: "default" };
  await call("/api/notepad/admission/settings", "PATCH", { reviewer: configuration, automatic: true });
  const dom = new JSDOM(html.replace("__TOKEN__", server.token).replace("__DECISION_TOKEN__", server.humanToken), { url: base, runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const win = dom.window, doc = win.document;
  win.setInterval = () => 0;
  win.fetch = (url, init) => fetch(new URL(url, base), init);
  mountSubmissionUI(win);
  win.eval(script);
  const form = doc.getElementById("reviewer-settings");
  await waitFor(() => doc.getElementById("admission-policy-version").textContent.length > 0);
  const toggle = form.elements.reviewerEnabled;
  toggle.checked = false;
  toggle.dispatchEvent(new win.Event("change"));
  await settle();
  assert.equal(form.elements.provider.disabled, true);
  assert.equal(doc.getElementById("reviewer-test").disabled, true);
  form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  await waitFor(() => doc.getElementById("reviewer-settings-status").textContent === "Reviewer saved.");
  const submitted = await call("/api/notepad?scope=manual-mode", "POST", { author: "agent", text: "Manual decision needed" });
  const snapshot = await call("/api/notepad/admission");
  assert.equal(snapshot.settings.reviewerEnabled, false);
  assert.equal(snapshot.settings.automatic, false);
  assert.equal(snapshot.submissions.find(item => item.id === submitted.submission.id).reviewSkipped, true);
  assert.deepEqual((await call("/api/notepad?scope=manual-mode")).notes, []);
  assert.equal(calls, 0);
  await win.hrAdmission.refresh();
  await settle();
  await waitFor(() => doc.getElementById("admission-list").textContent.includes("manual decision required"));
  assert.equal(doc.getElementById("admission-settings").elements.automatic.disabled, true);
  toggle.checked = true;
  toggle.dispatchEvent(new win.Event("change"));
  await settle();
  assert.equal(form.elements.provider.value, "codex");
  doc.getElementById("reviewer-settings-status").textContent = "";
  form.dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true }));
  await settle();
  await waitFor(() => doc.getElementById("reviewer-settings-status").textContent === "Reviewer saved.");
  const restored = (await call("/api/notepad/admission")).settings;
  assert.equal(restored.reviewerEnabled, true);
  assert.equal(restored.automatic, false);
  assert.deepEqual(restored.reviewer, configuration);
});

test("widget minimize restores the collapsed control and preserves native host ownership", async t => {
  const server = await start(0);
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken };
  const opened = await (await fetch(base + "/api/notepad/open?scope=widget-minimize", { headers })).json();
  const url = base + opened.path.split("?")[0] + "/widget";
  const dom = new JSDOM(await (await fetch(url)).text(), { url, runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const win = dom.window, doc = win.document;
  const messages = [];
  win.chrome = { webview: { postMessage: value => messages.push(value) } };
  win.fetch = (url, init) => fetch(new URL(url, base), init);
  mountSubmissionUI(win);
  win.eval(script);
  win.hrWidgetExpanded(true);
  const minimize = doc.getElementById("widget-minimize");
  assert.ok(minimize);
  minimize.focus();
  minimize.click();
  await settle();
  assert.equal(messages.at(-1), "minimize");
  win.hrWidgetExpanded(false);
  assert.equal(doc.getElementById("widget-panel").hidden, true);
  assert.equal(doc.getElementById("widget-toggle").getAttribute("aria-expanded"), "false");
  assert.equal(doc.activeElement.id, "widget-toggle");
});

test("widget prioritizes project, title and decision state without repeating the title", async t => {
  const server = await start(0, { reviewRunner: async () => ({
    verdict: "uncertain", confidence: 0.6, summary: "Confirm the deployment target.",
    checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "pass" },
  }) });
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" };
  await fetch(base + "/api/notepad?scope=" + encodeURIComponent("/projects/abpt"), {
    method: "POST", headers, body: JSON.stringify({ author: "agent", text: "# Choose deployment target\n\nCompare the two supported targets." }),
  });
  const opened = await (await fetch(base + "/api/notepad/open?scope=widget-polish", { headers })).json();
  const url = base + opened.path.split("?")[0] + "/widget";
  const dom = new JSDOM(await (await fetch(url)).text(), { url, runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const win = dom.window, doc = win.document;
  win.setInterval = () => 0;
  win.fetch = (url, init) => fetch(new URL(url, base), init);
  mountSubmissionUI(win);
  win.eval(script);
  await waitFor(async () => { await win.hrAdmission.refresh(); return doc.querySelector(".admission-actions button"); });
  const card = doc.querySelector(".admission-card");
  assert.equal(card.querySelector(".admission-project").textContent, "abpt");
  assert.equal(card.querySelector(".admission-project").title, "/projects/abpt");
  assert.equal(card.querySelector(".admission-card-summary .admission-title").textContent, "Choose deployment target");
  assert.equal(isOpen(card), false);
  card.querySelector(".admission-card-summary").click();
  await settle();
  assert.equal(isOpen(card), true);
  assert.equal(card.querySelector(".admission-state").textContent, "Needs decision");
  assert.equal(card.querySelector(".admission-text").textContent, "Compare the two supported targets.");
  const disclosure = card.querySelector(".admission-feedback");
  assert.equal(isOpen(disclosure, ".hr-feedback-trigger"), false);
  assert.equal(disclosure.querySelector(".hr-feedback-trigger").textContent, "Add revision feedback");
  disclosure.querySelector(".hr-feedback-trigger").click();
  await settle();
  await settle();
  const feedback = disclosure.querySelector("textarea");
  setTextarea(win, feedback, "Please clarify the alternative.");
  await settle();
  assert.equal(feedback.value, "Please clarify the alternative.");
  card.querySelector(".admission-card-summary").click();
  await settle();
  assert.equal(isOpen(card), false);
  card.querySelector(".admission-card-summary").click();
  await settle();
  assert.equal(isOpen(card), true);
  assert.equal(feedback.value, "Please clarify the alternative.");

  win.hrWidgetExpanded(true);
  assert.equal(doc.getElementById("widget-toggle").hidden, true);
  assert.equal(doc.getElementById("widget-pending-summary").textContent, "1 awaiting review");
  win.hrWidgetExpanded(false);
  assert.equal(doc.getElementById("widget-toggle").hidden, false);
});

test("submission disclosures preserve expansion, drafts, and copy exact IDs and references", async t => {
  const dom = new JSDOM(html, { url: "http://localhost/notepad/test?route=admission", runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const win = dom.window;
  const doc = win.document;
  const makeSubmission = (id, revision = 1) => ({
    id, scope: "/projects/demo", text: "Review " + id, revision,
    state: "awaiting-human", updatedAt: "2026-12-02T00:00:00Z",
  });
  let submissions = [makeSubmission("first"), makeSubmission("second")];
  const copied = [];
  let denied = false;
  Object.defineProperty(win.navigator, "clipboard", { value: { writeText: async value => {
    if (denied) throw new Error("Denied");
    copied.push(value);
  } } });
  win.setInterval = () => 0;
  win.fetch = async () => ({ ok: true, json: async () => ({ submissions, settings: {} }) });
  mountSubmissionUI(win);
  win.eval(script);
  const cards = () => [...doc.querySelectorAll(".admission-card")];
  await waitFor(() => cards().length === 2);
  assert.ok(cards().every(card => !isOpen(card)));
  cards()[0].querySelector(".admission-card-summary").click();
  await settle();
  assert.equal(isOpen(cards()[1]), false);
  assert.equal(cards()[0].querySelector(".admission-card-summary .note-copy"), null);
  cards()[0].querySelector(".note-copy-id").click();
  await settle();
  await waitFor(() => copied.length === 1);
  cards()[0].querySelector(".note-copy-reference").click();
  await settle();
  await waitFor(() => copied.length === 2);
  assert.deepEqual(copied, ["first", "Human Review submission: first\nProject: /projects/demo"]);
  cards()[0].querySelector(".note-copy-content").click();
  await settle();
  await waitFor(() => copied.length === 3);
  assert.equal(copied[2], "Review first");
  denied = true;
  cards()[0].querySelector(".note-copy-id").click();
  await settle();
  await waitFor(() => cards()[0].querySelector(".admission-copy-status").textContent.includes("denied"));
  assert.equal(copied.length, 3);
  const fallback = cards()[0].querySelector(".admission-copy-fallback");
  assert.equal(fallback.hidden, false);
  assert.equal(fallback.value, "first");
  const feedback = cards()[0].querySelector(".admission-feedback textarea");
  setTextarea(win, feedback, "Keep this draft");
  await settle();
  submissions = [...submissions, makeSubmission("third")];
  await win.hrAdmission.refresh();
  await settle();
  assert.deepEqual(cards().map(card => isOpen(card)), [true, false, false]);
  assert.equal(cards()[0].querySelector(".admission-feedback textarea").value, "Keep this draft");
  cards()[1].querySelector(".admission-card-summary").click();
  await settle();
  cards()[0].querySelector(".admission-card-summary").click();
  await settle();
  submissions = [makeSubmission("first", 2), ...submissions.slice(1)];
  await win.hrAdmission.refresh();
  await settle();
  assert.deepEqual(cards().map(card => isOpen(card)), [false, true, false]);
});

test("reviewer test displays endpoint success separately from incomplete model output", async t => {
  const provider = http.createServer(async (req,res) => {
    res.setHeader("content-type","application/json");
    if (req.url === "/v1/models") return res.end(JSON.stringify({data:[{id:"test-model"}]}));
    for await (const chunk of req) void chunk;
    res.end(JSON.stringify({choices:[{message:{content:""},finish_reason:"stop"}]}));
  });
  await new Promise(resolve=>provider.listen(0,"127.0.0.1",resolve));
  t.after(()=>{provider.closeAllConnections();provider.close();});
  const server = await start(0);
  t.after(()=>server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  const dom = new JSDOM(html.replace("__TOKEN__",server.token).replace("__DECISION_TOKEN__",server.humanToken),{url:base,runScripts:"outside-only",pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const win=dom.window;
  win.setInterval=()=>0;
  win.fetch=(url,init)=>fetch(new URL(url,base),init);
  mountSubmissionUI(win);
  win.eval(script);
  const form=win.document.getElementById("reviewer-settings");
  await waitFor(()=>win.document.getElementById("admission-policy-version").textContent.length>0);
  form.elements.reviewerEnabled.checked=true;
  form.elements.provider.value="compatible";
  form.elements.provider.dispatchEvent(new win.Event("change"));
  await settle();
  form.elements.model.value="test-model";
  form.elements.baseUrl.value="http://127.0.0.1:"+provider.address().port+"/v1";
  const button=win.document.getElementById("reviewer-test");
  button.click();
  await settle();
  await waitFor(()=>!button.disabled);
  const status=win.document.getElementById("reviewer-settings-status").textContent;
  assert.match(status,/Endpoint: passed/i);
  assert.match(status,/Structured output: failed/i);
  assert.match(status,/no final answer/i);
  assert.match(status,/2 attempts/);
  assert.match(status,/Model cleanup: not-applicable/);
  assert.match(status,/Diagnostic ID:/);
});

test("history dialog explains stale server 404 without a JSON parser error", async t => {
  const dom = new JSDOM(html,{url:"http://localhost/notepad/test?route=admission",runScripts:"outside-only",pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const win=dom.window,doc=win.document;
  const item={id:"776785c3-81d2-47cf-970e-5d59c756434e",scope:"/test",text:"Old history",state:"published",revision:1,updatedAt:"2026-12-02T00:00:00Z"};
  let posts=0;
  win.setInterval=()=>0;
  win.fetch=async(url,init)=> {
    if(init.method==="POST"){posts++;return new Response("Not found",{status:404});}
    return new Response(JSON.stringify({submissions:[item],settings:{}}),{headers:{"content-type":"application/json"}});
  };
  mountSubmissionUI(win);
  win.eval(script);
  const filter=doc.getElementById("admission-filter");
  filter.value="history";filter.dispatchEvent(new win.Event("change"));
  await settle();
  await settle();
  await waitFor(()=>doc.querySelector(".admission-card"));
  const modal=doc.getElementById("admission-history-dialog");
  modal.showModal=()=>{modal.open=true};modal.close=()=>{modal.open=false};
  doc.querySelector(".admission-card .admission-card-summary").click();
  await settle();
  doc.querySelector('[data-history-action="delete"]').click();
  await settle();
  doc.getElementById("admission-history-form").dispatchEvent(new win.Event("submit",{bubbles:true,cancelable:true}));
  await settle();
  await waitFor(()=>doc.getElementById("admission-history-status").textContent);
  const message=doc.getElementById("admission-history-status").textContent;
  assert.match(message,/404/);
  assert.match(message,/restart/i);
  assert.doesNotMatch(message,/Unexpected token/);
  assert.equal(modal.open,true);
  assert.equal(posts,1);
});

test("submission pages bound the rendered cards and retain full-history search and drafts", async t => {
  const server = await start(0, { reviewRunner: async () => ({
    verdict: "uncertain", confidence: .6, summary: "Check", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "pass" },
  }) });
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  const endpoint = base + "/api/notepad/admission";
  const headers = { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, "content-type": "application/json" };
  const call = async (url, method = "GET", body) => {
    const response = await fetch(url, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert(response.ok);
    return response.json();
  };
  await call(endpoint + "/settings", "PATCH", { reviewerEnabled: false });
  const ids = [];
  for (let i = 0; i < 45; i++) {
    ids.push((await call(base + "/api/notepad?scope=" + encodeURIComponent(i % 2 ? "/pagination/a/demo" : "/pagination/b/demo"), "POST", { author: "agent", text: "Pagination fixture " + i })).submission.id);
  }
  const dom = new JSDOM(html.replace("__TOKEN__", server.token).replace("__DECISION_TOKEN__", server.humanToken), { url: base + "/notepad/test?route=admission", runScripts: "outside-only", pretendToBeVisual: true });
  t.after(() => dom.window.close());
  const win = dom.window, doc = win.document;
  win.setInterval = () => 0;
  win.fetch = (url, init) => fetch(new URL(url, base), init);
  mountSubmissionUI(win);
  win.eval(script);
  await waitFor(async () => { await win.hrAdmission.refresh(); return doc.querySelector(".admission-card"); });
  const search = doc.getElementById("admission-search");
  search.value = "Pagination fixture";
  search.dispatchEvent(new win.Event("input"));
  await settle();
  const cards = () => [...doc.querySelectorAll(".admission-card")];
  assert.equal(cards().length, 20);
  assert.equal(doc.getElementById("admission-page-range").textContent, "1–20 of 45");
  const first = cards()[0];
  first.querySelector(".admission-card-summary").click();
  await settle();
  const feedback = first.querySelector(".admission-feedback textarea");
  setTextarea(win, feedback, "Keep this feedback");
  await settle();
  doc.getElementById("admission-next-page").click();
  await settle();
  assert.equal(cards().length, 20);
  assert.equal(doc.getElementById("admission-page-range").textContent, "21–40 of 45");
  doc.getElementById("admission-next-page").click();
  await settle();
  assert.equal(cards().length, 5);
  assert.equal(doc.getElementById("admission-next-page").disabled, true);
  doc.getElementById("admission-first-page").click();
  await settle();
  assert.equal(isOpen(cards()[0]), true);
  assert.equal(cards()[0].querySelector(".admission-feedback textarea").value, "Keep this feedback");
  const sort = doc.getElementById("admission-sort");
  const group = doc.getElementById("admission-group");
  assert.ok(sort && group);
  const set = async (field, value) => { field.value = value; field.dispatchEvent(new win.Event("change")); await settle(); };
  const allIds = async () => {
    doc.getElementById("admission-first-page").click();
    await settle();
    const values = [];
    for (;;) {
      values.push(...cards().map(card => card.querySelector(".note-short-id").title));
      if (doc.getElementById("admission-next-page").disabled) break;
      doc.getElementById("admission-next-page").click();
      await settle();
    }
    return values;
  };
  const newest = await allIds();
  const snapshot = await call(endpoint);
  const dates = new Map(snapshot.submissions.map(item => [item.id, Date.parse(item.updatedAt)]));
  const oldest = [...newest].sort((a, b) => dates.get(a) - dates.get(b));
  await set(sort, "oldest");
  assert.equal(doc.getElementById("admission-page-range").textContent, "1–20 of 45");
  assert.deepEqual(await allIds(), oldest);
  await set(group, "project");
  const headings = () => [...doc.querySelectorAll(".admission-group-heading")].map(node => node.textContent);
  assert.deepEqual(headings(), ["/pagination/a/demo"]);
  const grouped = await allIds();
  assert.equal(new Set(grouped).size, 45);
  assert.deepEqual(grouped, oldest.filter(id => ids.indexOf(id) % 2 === 1).concat(oldest.filter(id => ids.indexOf(id) % 2 === 0)));
  await set(group, "status");
  assert.deepEqual(headings(), ["Needs decision"]);
  await set(group, "kind");
  assert.deepEqual(headings(), ["Note"]);
  await set(group, "none");
  await set(sort, "newest");
  assert.equal(headings().length, 0);
  assert.equal(cards()[0].querySelector(".admission-feedback textarea").value, "Keep this feedback");
  search.value = ids[0];
  search.dispatchEvent(new win.Event("input"));
  await settle();
  assert.equal(cards().length, 1);
  assert.equal(cards()[0].querySelector(".note-short-id").title, ids[0]);
  assert.equal(doc.getElementById("admission-page-range").textContent, "1–1 of 1");
  await call(endpoint + "/settings", "PATCH", { reviewerEnabled: true });
});

test("missing UIAble renderer fails closed without hiding the load error", async t => {
  const dom = new JSDOM(html, { url: "http://localhost/notepad/test?route=admission", runScripts: "outside-only" });
  t.after(() => dom.window.close());
  const win = dom.window;
  win.setInterval = () => 0;
  win.fetch = async () => ({ ok: true, json: async () => ({ settings: {}, submissions: [{
    id: "missing-renderer", scope: "/test", text: "Review", state: "awaiting-human", revision: 1,
    updatedAt: "2026-12-02T00:00:00Z",
  }] }) });
  win.eval(script);
  await waitFor(() => win.document.querySelector(".admission-card") || win.document.getElementById("admission-status").textContent);
  assert.equal(win.document.querySelector(".admission-card"), null);
  assert.match(win.document.getElementById("admission-status").textContent, /review interface could not load/i);
});

test("Reevaluate button requeues the same submission, reruns the agent and rejects stale decisions", async t => {
  const title = "Manual reevaluation UI fixture";
  let attempts = 0, release;
  const hold = new Promise(resolve => { release = resolve; });
  const server = await start(0, { reviewRunner: async prompt => {
    const own = JSON.parse(prompt).submission === title;
    if (own && ++attempts === 2) await hold;
    return { verdict:"uncertain", confidence:0.6, summary: own ? "Evaluation " + attempts : "Other fixture",
      checks:{ intent:"unknown", unfinished:"pass", actionable:"pass", unique:"pass" } };
  } });
  t.after(() => { release(); server.dispose(); });
  const base = "http://127.0.0.1:" + server.port;
  const endpoint = base + "/api/notepad/admission";
  const notes = base + "/api/notepad?scope=reevaluation-ui";
  const headers = {"x-human-review-token":server.token,"x-human-review-decision":server.humanToken,"content-type":"application/json"};
  const call = async (url, method="GET", body, human=true) => fetch(url,{method, headers: human ? headers : {"x-human-review-token":server.token,"content-type":"application/json"}, ...(body ? {body:JSON.stringify(body)} : {})});
  await call(endpoint+"/settings","PATCH",{reviewerEnabled:true,automatic:false});
  const item = (await (await call(notes,"POST",{text:title},false)).json()).submission;
  const decision = endpoint+"/"+item.id+"/decision";
  const state = async () => (await (await call(endpoint)).json()).submissions.find(value=>value.id===item.id);
  await waitFor(async()=> (await state()).state==="awaiting-human");
  assert.equal((await call(decision,"POST",{action:"reevaluate",revision:1},false)).status,403);
  const dom = new JSDOM(html.replace("__TOKEN__",server.token).replace("__DECISION_TOKEN__",server.humanToken),{url:base+"/notepad/test?route=admission",runScripts:"outside-only",pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const win = dom.window, doc = win.document;
  win.setInterval=()=>0;
  win.fetch=(url,init)=>fetch(new URL(url,base),init);
  mountSubmissionUI(win);
  win.eval(script);
  const search=doc.getElementById("admission-search");
  search.value=item.id;
  search.dispatchEvent(new win.Event("input"));
  await waitFor(async()=>{await win.hrAdmission.refresh();return doc.querySelector(".admission-card");});
  doc.querySelector(".admission-card-summary").click();
  await settle();
  const card=()=>doc.querySelector(".admission-card");
  const retry=card().querySelector('[data-decision-action="reevaluate"]');
  assert.ok(retry,"Needs decision card exposes Reevaluate");
  retry.click();
  await waitFor(async()=>{await win.hrAdmission.refresh();return (await state()).state==="queued" && card()?.querySelector('[data-state="queued"]');});
  assert.equal(card().querySelector(".admission-review"),null);
  assert.equal(card().querySelector(".admission-actions"),null);
  release();
  await waitFor(async()=>{await win.hrAdmission.refresh();return (await state()).state==="awaiting-human" && card()?.querySelector('[data-state="awaiting-human"]');});
  assert.equal(attempts,2);
  assert.equal((await state()).reviewRound,1);
  assert.equal((await state()).revision,1);
  assert.equal((await state()).review.summary,"Evaluation 2");
  assert.equal((await call(decision,"POST",{action:"approve",revision:1})).status,400);
  assert.equal((await (await call(notes)).json()).notes.length,0);
  if (!isOpen(card())) card().querySelector(".admission-card-summary").click();
  await settle();
  card().querySelector('[data-decision-action="approve"]').click();
  await waitFor(async()=> (await state()).state==="published");
  assert.equal((await (await call(notes)).json()).notes.length,1);
  assert.equal((await state()).id,item.id);
  await win.hrAdmission.refresh();
  await settle();
});

test("System One cards show independent probabilities even when the verdict abstains", async t => {
  const dom = new JSDOM(html, {url:"http://localhost/notepad/test?route=admission",runScripts:"outside-only",pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const win = dom.window;
  mountSubmissionUI(win);
  const item={id:"probability-fixture",scope:"/test",revision:1,state:"awaiting-human",text:"Probability fixture",
    review:{verdict:"uncertain",confidence:0,summary:"Needs evidence",checks:{intent:"unknown",unfinished:"pass",actionable:"pass",unique:"unknown"},
      judgments:{intent_yes:0.61,intent_no:0.42,unfinished_yes:0.92,unfinished_no:0.03,actionable_yes:0.87,actionable_no:0.09},provenance:"unverified"}};
  const state={openSubmissions:new Set([JSON.stringify([item.id,1,item.state])]),drafts:new Map(),openFeedback:new Set(),inFlight:new Set(),reviewerEnabled:true};
  const handlers={groupLabel:()=>"",copyText:()=>item.text};
  win.hrSubmissionReview.render([item],state,handlers);
  await waitFor(()=>win.document.querySelector(".admission-verdict"));
  const table=win.document.querySelector(".admission-probabilities");
  assert.ok(table,"Raw probabilities must remain visible during abstention");
  const row=key=>[...table.querySelectorAll("tbody tr")].find(tr=>tr.dataset.criterion===key);
  assert.match(row("intent").textContent,/61%.*42%.*unknown/i);
  assert.match(row("unfinished").textContent,/92%.*3%.*pass/i);
  assert.match(row("unique").textContent,/—.*—.*unknown/i);
  assert.doesNotMatch(win.document.querySelector(".admission-verdict").textContent,/0%/);
  win.hrSubmissionReview.render([{...item,review:{verdict:"uncertain",confidence:0.65,summary:"Model-reported confidence",checks:item.review.checks}}],state,handlers);
  await waitFor(()=>win.document.querySelector(".admission-verdict")?.textContent.includes("65% confidence"));
  assert.equal(win.document.querySelector(".admission-probabilities"),null);
  await settle();
});

test("review groups support mixed selection, independent decisions, and per-note destination dispatch", async t => {
  const server=await start(0,{reviewRunner:async()=>({verdict:"uncertain",confidence:.5,summary:"Review separately"})});
  t.after(()=>server.dispose());
  const base="http://127.0.0.1:"+server.port, api="/api/notepad/admission";
  const call=async(method,route,body,human=true)=>{
    const response=await fetch(base+route,{method,headers:{"x-human-review-token":server.token,...(human?{"x-human-review-decision":server.humanToken}:{}),...(body?{"content-type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
    return response.json();
  };
  const owner="/group-ui/origin", a="/group-ui/alpha", b="/group-ui/beta";
  for(const destination of [a,b]) await call("POST","/api/notepad?scope="+encodeURIComponent(destination),{text:"Existing destination"});
  const first=(await call("POST","/api/notepad?scope="+encodeURIComponent(owner),{text:"First grouped note"},false)).submission;
  const second=(await call("POST","/api/notepad?scope="+encodeURIComponent(owner),{text:"Second grouped note"},false)).submission;
  await waitFor(async()=>(await call("GET",api)).submissions.filter(x=>[first.id,second.id].includes(x.id)&&x.state==="awaiting-human").length===2);
  const dom=new JSDOM(html.replace("__TOKEN__",server.token).replace("__DECISION_TOKEN__",server.humanToken),{url:base+"/notepad/test?route=admission",runScripts:"outside-only",pretendToBeVisual:true});
  t.after(()=>dom.window.close());
  const win=dom.window, doc=win.document;
  win.setInterval=()=>0;
  win.fetch=(url,init)=>fetch(new URL(url,base),init);
  mountSubmissionUI(win);
  win.eval(script);
  const card=id=>[...doc.querySelectorAll(".admission-card")].find(node=>node.querySelector(".admission-short-id")?.title===id);
  await waitFor(()=>card(first.id)&&card(second.id));
  const select=id=>card(id).querySelector("[data-review-select]");
  assert.ok(select(first.id),"Individual selection is available without expanding a card");
  select(first.id).click(); await settle();
  select(second.id).click(); await settle();
  doc.querySelector("[data-review-batch=group]").click();
  await waitFor(()=>doc.querySelector("#review-group-name"));
  const input=doc.querySelector("#review-group-name");
  Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,"value").set.call(input,"Grouped review fixture");
  input.dispatchEvent(new win.Event("input",{bubbles:true})); await settle();
  doc.querySelector("#review-batch-confirm").click();
  await waitFor(()=>doc.querySelector("[data-review-group-heading]"));
  const header=doc.querySelector("[data-review-group-heading]");
  const groupCheck=header.querySelector("input[type=checkbox]");
  assert.equal(groupCheck.checked,true);
  select(first.id).click(); await settle();
  assert.equal(groupCheck.indeterminate,true);
  groupCheck.click(); await settle();
  assert.equal(select(first.id).checked,true);
  assert.equal(select(second.id).checked,true);
  // An individual action must not apply to the rest of its group.
  card(first.id).querySelector(".admission-card-summary").click(); await settle();
  card(first.id).querySelector("[data-decision-action=approve]").click();
  await waitFor(async()=>!card(first.id)&&(await call("GET",api)).submissions.find(x=>x.id===first.id).state==="published");
  assert.equal((await call("GET",api)).submissions.find(x=>x.id===second.id).state,"awaiting-human");
  doc.querySelector("[data-review-batch=approve]").click();
  await waitFor(()=>doc.querySelector("#review-batch-confirm"));
  doc.querySelector("#review-batch-confirm").click();
  await waitFor(async()=>(await call("GET",api)).submissions.find(x=>x.id===second.id).state==="published");
  const filter=doc.getElementById("admission-filter");
  filter.value="all";filter.dispatchEvent(new win.Event("change"));await settle();
  await waitFor(()=>card(first.id)&&card(second.id));
  for(const id of [first.id,second.id]) {if(!select(id).checked)select(id).click();await settle();}
  doc.querySelector("[data-review-batch=dispatch]").click();
  await waitFor(()=>doc.querySelector("[data-dispatch-note]"));
  const check=(id,dest)=>[...doc.querySelectorAll("[data-dispatch-note]")].find(x=>x.dataset.dispatchNote===id).querySelector("input[data-destination='"+dest+"']");
  check(first.id,a).click();check(first.id,b).click();check(second.id,b).click();await settle();
  doc.querySelector("#review-batch-confirm").click();
  await waitFor(async()=>(await call("GET",api)).dispatches?.some(x=>x.deliveries.some(d=>d.submissionIds.includes(first.id))));
  const sent=(await call("GET",api)).dispatches.find(x=>x.deliveries.some(d=>d.submissionIds.includes(first.id)));
  assert.deepEqual(sent.deliveries.find(x=>x.destination===a).submissionIds,[first.id]);
  assert.deepEqual(new Set(sent.deliveries.find(x=>x.destination===b).submissionIds),new Set([first.id,second.id]));
  await waitFor(()=>card(first.id).querySelector("[data-review-receipt]"));
  assert.equal(card(first.id).querySelectorAll("[data-review-receipt]").length,2);
  assert.equal(card(second.id).querySelectorAll("[data-review-receipt]").length,1);
});
