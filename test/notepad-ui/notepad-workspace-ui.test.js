import { notepadClient } from "../../scripts/test-support/notepad-client.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { JSDOM } from "jsdom";

const root = path.resolve("src/notepad");
const page = fs.readFileSync(path.join(root, "index.html"), "utf8");
const client = notepadClient;
const project = "/workspace/demo";
const notes = [
  { id: "note-a", text: "# Onboarding copy\nFollow up #ux #copy", status: "pending",
    author: "user", createdAt: "2026-11-17T15:24:00.000Z" },
  { id: "note-b", text: "Resolved export", status: "done",
    author: "agent", createdAt: "2026-11-16T13:18:00.000Z" },
];
const reports = [{
  id: "report-a", text: "Export takes too long", status: "pending", author: "agent",
  createdAt: "2026-11-17T16:15:00.000Z",
  bugReport: { sourceScope: "/workspace/browser", sourceNoteId: "original",
    expected: "Fast export", actual: "Sluggish", steps: "Use export" },
}];
const flush = async () => {
  for (let i = 0; i < 7; i += 1) await new Promise(resolve => setImmediate(resolve));
};
async function open(options = {}) {
  const dom = new JSDOM(page.replace("__TOKEN__", "test-token"), {
    url: "http://localhost/notepad/preview?scope=" + encodeURIComponent(project) + (options.route ? "&route=" + options.route : ""),
    runScripts: "outside-only",
  });
  const { window } = dom;
  Object.defineProperty(window.document, "hidden", { value: false });
  window.setInterval = callback => { options.onTick?.(callback); return 1; };
  if (options.now) window.Date.now = options.now;
  window.fetch = async url => ({
    ok: true, status: 200,
    json: async () => url === "/api/notepad/scopes" ? { scopes: [project] }
      : url === "/api/notepad/reviews" ? { reviews: options.reviews || [] }
      : url === "/api/notepad/workspace" ? { projects: [{ scope: project, notes: options.notes || notes, reports, handoffs: options.handoffs || [] }] }
      : { notes, reports, handoffs: [] },
  });
  if (options.storage) {
    window.localStorage.setItem("human-review-notepad.ui", JSON.stringify(options.storage));
  }
  window.eval(client);
  await flush();
  return dom;
}

test("approved note layout shows timestamps beside cards and tags beneath headings", async () => {
  const dom = await open();
  try {
    const { document } = dom.window;
    document.querySelector('[data-filter="all"]').click();
    const card = [...document.querySelectorAll(".note")].find(item =>
      item.querySelector(".note-summary-title")?.textContent === "Onboarding copy");
    assert.ok(card);
    assert.equal(card.querySelector("time.note-time")?.getAttribute("datetime"), notes[0].createdAt);
    assert.ok(card.querySelector(".note-date-rail"), "timestamp lives outside the disclosure card");
    assert.equal(card.querySelector("details").contains(card.querySelector("time.note-time")), false);
    assert.deepEqual([...card.querySelectorAll(".note-tag")].map(item => item.textContent), ["ux", "copy"]);
    const summary = card.querySelector("summary");
    assert.ok(summary.querySelector(".note-tags"), "tags grouped under heading");
    assert.ok(summary.querySelector(".note-summary-title"));
    assert.equal(card.querySelector("details").open, false);
    assert.ok(card.querySelector(".note-copy-reference"), "existing actions preserved");
  } finally {
    dom.window.close();
  }
});

test("note creation ages stay current without losing exact timestamps", async () => {
  let now = Date.parse("2026-11-17T15:44:00.000Z");
  let tick;
  const dom = await open({ now: () => now, onTick: callback => { tick = callback; } });
  try {
    const { document } = dom.window;
    document.querySelector('[data-filter="all"]').click();
    const age = id => document.querySelector(`[data-note-id="${id}"]`)
      .closest(".note").querySelector("time.note-relative-time");
    assert.equal(age("note-a")?.textContent, "20 minutes ago");
    assert.equal(age("note-a")?.getAttribute("datetime"), notes[0].createdAt);
    assert.equal(age("note-b")?.textContent, "1 day ago");

    now = Date.parse("2026-11-17T15:44:01.000Z");
    tick();
    assert.equal(age("note-a")?.textContent, "21 minutes ago");
    now = Date.parse("2026-11-17T16:24:00.000Z");
    tick();
    assert.equal(age("note-a")?.textContent, "1 hour ago");
    now = Date.parse("2026-11-17T16:24:01.000Z");
    tick();
    assert.equal(age("note-a")?.textContent, "2 hours ago");

    now = Date.parse("2026-11-18T13:18:00.000Z");
    tick();
    await flush();
    assert.equal(age("note-b")?.textContent, "2 days ago");
    assert.equal(age("note-b")?.getAttribute("datetime"), notes[1].createdAt);
    document.querySelector('[data-route="settings"]').click();
    document.querySelector('[data-settings-view="notepad"]').click();
    assert.ok(document.querySelector("#settings-note-preview time.note-relative-time"));
  } finally {
    dom.window.close();
  }
});

test("workspace navigation displays task and report records in the shared inbox", async () => {
  const dom = await open();
  try {
    const { document } = dom.window;
    const tasks = document.querySelector(".all-projects");
    tasks.click();
    await flush();
    assert.equal(document.querySelector(".all-projects").getAttribute("aria-current"), "page");
    assert.equal(document.getElementById("workspace-page").hidden, false);
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 3);
    assert.match(document.getElementById("workspace-results").textContent, /Onboarding copy/);
    assert.match(document.getElementById("workspace-results").textContent, /Resolved export/);
    const issueView = document.getElementById("workspace-report-view");
    issueView.value = "inbox";
    issueView.dispatchEvent(new dom.window.Event("change"));
    await flush();
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 1);
    document.querySelector("[data-workspace-record]").click();
    assert.match(document.getElementById("workspace-inspector").textContent, /Fast export/);
    assert.match(document.getElementById("workspace-inspector").textContent, /Sluggish/);
    const inspector = document.getElementById("workspace-inspector");
    assert.equal(inspector.querySelector(".inspector-extra-actions summary"), null);
    const promote = [...inspector.querySelectorAll("button")].find(button => button.textContent === "Move to Notes");
    assert.ok(promote);
    assert.equal(promote.closest("details"), null, "report actions must be directly accessible");
    assert.equal(inspector.querySelector("#workspace-open-owner").closest("details"), null);

  } finally { dom.window.close(); }
});

test("settings navigation and display preferences persist without changing notes", async () => {
  const dom = await open();
  try {
    const { document, Event, localStorage } = dom.window;
    document.querySelector('[data-route="settings"]').click();
    const settings = document.getElementById("settings-page");
    assert.equal(settings.hidden, false);
    const preference = document.querySelector('[data-pref="showDate"]');
    assert.ok(preference.checked);
    preference.checked = false;
    preference.dispatchEvent(new Event("change", { bubbles: true }));
    assert.equal(JSON.parse(localStorage.getItem("human-review-notepad.ui")).showDate, false);
    document.querySelector('[data-settings-view="workflow"]').click();
    assert.equal(document.getElementById("settings-workflow").hidden, false);
    assert.equal(document.getElementById("settings-notepad").hidden, true);
    document.querySelector('.all-projects').click();
    await flush();
    assert.equal(document.getElementById("workspace-page").hidden, false);
    assert.equal(document.querySelector(".hud").classList.contains("hide-date-rail"), true);
  } finally {
    dom.window.close();
  }
});

test("settings previews reflect project records and display preferences", async () => {
  const dom = await open();
  try {
    const { document } = dom.window;
    document.querySelector('[data-route="settings"]').click();
    document.querySelector('[data-settings-view="notepad"]').click();
    const notePreview = document.getElementById("settings-note-preview");
    assert.match(notePreview.textContent, /Onboarding copy/);
    assert.match(notePreview.textContent, /ux/i);
    assert.ok(notePreview.querySelector("time"));
    document.querySelector('[data-pref="showDate"]').click();
    assert.equal(notePreview.querySelector("time"), null);

    document.querySelector('[data-settings-view="inbox"]').click();
    const reportPreview = document.getElementById("settings-report-preview");
    assert.match(reportPreview.textContent, /Export takes too long/);
    assert.match(reportPreview.textContent, /From browser/);
    document.querySelector('[data-pref="showSource"]').click();
    assert.doesNotMatch(reportPreview.textContent, /From browser/);
  } finally {
    dom.window.close();
  }
});

test("filtered selection keeps hidden note selections and theme preference persists", async () => {
  const dom = await open();
  try {
    const { document, Event, localStorage } = dom.window;
    document.querySelector('[data-filter="all"]').click();
    const query = document.getElementById("notes-query");
    query.value = "Onboarding";
    query.dispatchEvent(new Event("input"));
    assert.equal(document.querySelectorAll(".note").length, 1);
    document.getElementById("notes-select-filtered").click();
    query.value = "Resolved";
    query.dispatchEvent(new Event("input"));
    assert.match(document.getElementById("selected-count").textContent, /1 selected · 1 hidden/);
    document.getElementById("notes-select-filtered").click();
    document.getElementById("notes-search-reset").click();
    assert.equal(document.querySelectorAll(".note-choice:checked").length, 2);
    document.querySelector('[data-route="settings"]').click();
    const theme = document.getElementById("notepad-theme");
    theme.value = "dark";
    theme.dispatchEvent(new Event("change"));
    assert.equal(document.documentElement.dataset.theme, "dark");
    assert.equal(JSON.parse(localStorage.getItem("human-review-notepad.ui")).theme, "dark");
  } finally { dom.window.close(); }
});

test("every record route uses the shared inbox and sidebar collapse preserves navigation", async () => {
  const dom = await open();
  try {
    const { document } = dom.window;
    document.querySelector('.all-projects').click();
    await flush();
    for (const [view, count] of [["all",3], ["notes",2], ["inbox",1], ["reports",1]]) {
      const filter = document.getElementById("workspace-report-view");
      filter.value = view;
      filter.dispatchEvent(new dom.window.Event("change"));
      assert.equal(document.getElementById("workspace-page").hidden, false, view);
      assert.equal(document.getElementById("workspace-title").textContent, "Inbox");
      assert.equal(document.querySelectorAll("[data-workspace-record]").length, count);
      assert.equal(document.getElementById("workspace-inspector").hidden, true);
    }
    const toggle = document.getElementById("workspace-sidebar-toggle");
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    toggle.click();
    document.getElementById("projects-toggle").click();
    toggle.click();
    assert.equal(document.querySelector(".hud").classList.contains("sidebar-collapsed"), true);
    assert.equal(document.getElementById("notebook-project-list").hidden, true);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    document.querySelector('[data-route="settings"]').click();
    await flush();
    assert.equal(document.getElementById("settings-page").hidden, false);
    assert.equal(document.getElementById("notebook-project-list").hidden, true);
    document.querySelector('#settings-page [data-sidebar-toggle]').click();
    assert.equal(document.getElementById("notebook-project-list").hidden, false);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
  } finally { dom.window.close(); }
});

test("Projects disclosure and sidebar collapse are independent", async () => {
  const dom = await open();
  try {
    const { document } = dom.window;
    document.querySelector('.all-projects').click();
    await flush();
    const projects = document.getElementById("notebook-project-list");
    const toggle = document.getElementById("projects-toggle");
    const sidebar = document.getElementById("sidebar-brand-toggle");
    assert.ok(toggle && sidebar);
    assert.equal(sidebar.getAttribute("aria-expanded"), "false");
    sidebar.click();
    assert.equal(projects.hidden, true);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    toggle.click();
    assert.equal(projects.hidden, false);
    toggle.click();
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(projects.hidden, true);
    assert.equal(document.getElementById("workspace-scope-filter").hidden, false);
    assert.equal(document.querySelector(".hud").classList.contains("sidebar-collapsed"), false);
    sidebar.click();
    assert.equal(sidebar.getAttribute("aria-expanded"), "false");
    assert.equal(toggle.hidden, true);
    document.querySelector('button[data-route="settings"]').click();
    await flush();
    sidebar.click();
    assert.equal(sidebar.getAttribute("aria-expanded"), "true");
    assert.equal(toggle.hidden, false);
    assert.equal(toggle.getAttribute("aria-expanded"), "false");
    assert.equal(projects.hidden, true);
    toggle.click();
    assert.equal(projects.hidden, false);
    assert.equal(toggle.getAttribute("aria-expanded"), "true");
    document.querySelector('.all-projects').click();
    await flush();
    assert.equal(projects.hidden, false);
    assert.equal(document.getElementById("workspace-scope-filter").hidden, false);
  } finally { dom.window.close(); }
});

test("redundant sidebar destinations are consolidated without losing promoted reports or old links", async () => {
  const promoted = { ...notes[1], id: "promoted", text: "Promoted issue", bugReport: reports[0].bugReport };
  const dom = await open({ notes: [...notes, promoted], route: "reports" });
  try {
    const { document, Event } = dom.window;
    assert.equal(document.querySelector('[data-route="tasks"]'), null);
    assert.equal(document.querySelector('.workspace-nav [data-route="reports"]'), null);
    assert.equal(document.querySelector('button[data-route="conversations"]'), null);
    assert.equal(document.querySelector(".all-projects").getAttribute("aria-current"), "page");
    assert.equal(document.getElementById("workspace-title").textContent, "Inbox");
    const filter = document.getElementById("workspace-report-view");
    assert.equal(filter.value, "reports");
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 2);
    filter.value = "inbox";
    filter.dispatchEvent(new Event("change"));
    await flush();
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 1);
    filter.value = "reports";
    filter.dispatchEvent(new Event("change"));
    await flush();
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 2);
    assert.match(document.getElementById("workspace-results").textContent, /Promoted issue/);
    filter.value = "notes";
    filter.dispatchEvent(new Event("change"));
    await flush();
    assert.equal(filter.closest("label").hidden, false);
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 3);
    const grouping = document.getElementById("workspace-note-grouping");
    grouping.value = "status";
    grouping.dispatchEvent(new Event("change"));
    assert.equal(document.querySelectorAll("#workspace-results > section").length, 2);
  } finally { dom.window.close(); }
  const legacy = await open({ route: "tasks" });
  try {
    const { document } = legacy.window;
    assert.equal(document.querySelector(".all-projects").getAttribute("aria-current"), "page");
    assert.equal(document.getElementById("workspace-title").textContent, "Inbox");
    assert.equal(document.getElementById("workspace-note-grouping").value, "status");
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 2);
  } finally { legacy.window.close(); }
});

test("notepad searches full and partial record IDs alongside existing text and project matches", async () => {
  const dom = await open({ route: "workspace", handoffs: [
    { id: "delivery-xyz", notes: [{id: "sent-note", text: "Handoff payload"}], status: "pending" },
  ] });
  try {
    const { document, Event } = dom.window;
    const query = document.getElementById("workspace-query");
    const band = () => document.querySelector("#workspace-results .record-band");
    assert.equal(band().getAttribute("aria-expanded"), "false");
    assert.equal(document.getElementById("workspace-inspector").hidden, true);
    band().click();
    assert.equal(band().getAttribute("aria-expanded"), "true");
    await flush();
    assert.equal(band().getAttribute("aria-expanded"), "true");
    band().click();
    for (const [value, ids] of [
      ["  NOTE-A  ", ["note-a"]],
      ["note-", ["note-a", "note-b"]],
      ["REPORT-A", ["report-a"]],
      ["delivery-xyz", ["delivery-xyz"]],
      ["Onboarding", ["note-a"]],
      [project, ["delivery-xyz", "note-a", "note-b", "report-a"]],
      ["not-found", []],
    ]) {
      query.value = value;
      query.dispatchEvent(new Event("input"));
      const actual = [...document.querySelectorAll("[data-workspace-record]")]
        .map(row => JSON.parse(row.dataset.workspaceRecord)[2]).toSorted();
      assert.deepEqual(actual, ids, value);
      if (ids.length) assert.equal(band().getAttribute("aria-expanded"), "true", value);
    }
    query.value = "";
    query.dispatchEvent(new Event("input"));
    assert.equal(band().getAttribute("aria-expanded"), "false");
    const copied = [];
    Object.defineProperty(dom.window.navigator, "clipboard", { value: { writeText: async value => copied.push(value) } });
    for (const id of ["note-a", "report-a"]) {
      const row = [...document.querySelectorAll("[data-workspace-record]")]
        .find(element => JSON.parse(element.dataset.workspaceRecord)[2] === id);
      assert.equal(row.querySelector(".record-face-id")?.title, id);
      assert.equal(row.querySelector(".record-face-id")?.textContent, "#" + id.slice(0, 8));
      row.closest("section").querySelector(".record-band").click();
      row.click();
      assert.equal(document.querySelector("#workspace-inspector .record-identifier code")?.textContent, id);
      document.querySelector("#workspace-inspector .note-copy-content").click();
      await flush();
    }
    assert.deepEqual(copied, [notes[0].text, reports[0].text + "\n\nExpected: Fast export\nActual: Sluggish\nSteps: Use export"]);
    const localQuery = document.getElementById("notes-query");
    document.querySelector('[data-filter="all"]').click();
    localQuery.value = "  NOTE-B  ";
    localQuery.dispatchEvent(new Event("input"));
    assert.equal(document.querySelectorAll(".note").length, 1);
    assert.match(document.querySelector(".note").textContent, /Resolved export/);
    const disclosure = document.querySelector(".note-disclosure");
    assert.equal(disclosure.querySelector("summary .record-identifier"), null);
    disclosure.open = true;
    assert.equal(disclosure.querySelector(".note-expanded .record-identifier code")?.textContent, "note-b");
  } finally { dom.window.close(); }
});

test("review groups start closed, preserve manual expansion, and reveal search matches", async () => {
  const dom = await open({ reviews: [
    { key: "review-a", target: "/workspace/demo/alpha.md", owner: project, mode: "file", status: "open" },
    { key: "review-b", target: "/workspace/demo/beta.md", owner: project, mode: "file", status: "idle" },
  ] });
  try {
    const { document, Event } = dom.window;
    document.querySelector('[data-route="reviews"]').click();
    await flush();
    const bands = () => [...document.querySelectorAll("#review-list .record-band")];
    assert.equal(bands().length, 2);
    assert.ok(bands().every(band => band.getAttribute("aria-expanded") === "false"));
    bands()[0].click();
    document.getElementById("reviews-refresh").click();
    await flush();
    assert.equal(bands()[0].getAttribute("aria-expanded"), "true");
    const query = document.getElementById("review-query");
    query.value = "beta";
    query.dispatchEvent(new Event("input"));
    assert.equal(bands().length, 1);
    assert.equal(bands()[0].getAttribute("aria-expanded"), "true");
    query.value = "";
    query.dispatchEvent(new Event("input"));
    assert.equal(bands()[0].getAttribute("aria-expanded"), "true");
    assert.equal(bands()[1].getAttribute("aria-expanded"), "false");
    document.querySelector('[data-review-record="review-a"]').click();
    assert.equal(document.querySelector("#review-inspector .record-identifier code")?.textContent, "review-a");
  } finally { dom.window.close(); }
});

test("issue report deletion identifies affected source and requires modal confirmation", async () => {
  const dom = await open({ route: "workspace" });
  try {
    const { document, Event } = dom.window;
    const modal = document.getElementById("workspace-delete-dialog");
    modal.showModal = () => { modal.open = true; };
    modal.close = () => { modal.open = false; };
    const query = document.getElementById("workspace-query");
    query.value = "REPORT-A";
    query.dispatchEvent(new Event("input"));
    document.querySelector("[data-workspace-record]").click();
    const remove = [...document.querySelectorAll("#workspace-inspector button")].find(button => button.textContent === "Delete report");
    assert.ok(remove);
    remove.click();
    assert.equal(modal.open, true);
    assert.match(document.getElementById("workspace-delete-title").textContent, /report/i);
    assert.match(document.getElementById("workspace-delete-warning").textContent, /source note/i);
    assert.match(document.getElementById("workspace-delete-warning").textContent, /original/);
    document.getElementById("workspace-delete-cancel").click();
    assert.equal(modal.open, false);
    assert.ok(document.querySelector("[data-workspace-record]"));
  } finally { dom.window.close(); }
});

test("visible record sort updates the saved-view sort and preserves grouping and inspection", async () => {
  const dom = await open({ route: "workspace" });
  try {
    const { document, Event } = dom.window;
    const ids = () => [...document.querySelectorAll("[data-workspace-record]")].map(row => JSON.parse(row.dataset.workspaceRecord)[2]);
    const sort = document.getElementById("workspace-visible-sort");
    const saved = document.getElementById("workspace-sort");
    assert.ok(sort);
    assert.equal(sort.value, saved.value);
    const group = document.getElementById("workspace-group");
    group.value = "none";
    group.dispatchEvent(new Event("input"));
    const before = ids();
    document.querySelector("[data-workspace-record]").click();
    const inspected = document.querySelector("[data-workspace-record][aria-pressed=true]").dataset.workspaceRecord;
    sort.value = "newest";
    sort.dispatchEvent(new Event("change"));
    assert.deepEqual(ids(), [...before].reverse());
    assert.equal(saved.value, "newest");
    assert.equal(document.querySelector("[data-workspace-record][aria-pressed=true]").dataset.workspaceRecord, inspected);
    saved.value = "oldest";
    saved.dispatchEvent(new Event("input"));
    assert.equal(sort.value, "oldest");
    assert.deepEqual(ids(), before);
    document.getElementById("workspace-reset").click();
    assert.equal(sort.value, "newest");
  } finally { dom.window.close(); }
});

test("review sort orders by full timestamps within status groups, not displayed time", async () => {
  const dom = await open({ reviews: [
    { key: "review-old", target: "/workspace/demo/old.md", owner: project, mode: "file", status: "open", updatedAt: "2026-11-16T23:59:00Z" },
    { key: "review-new", target: "/workspace/demo/new.md", owner: project, mode: "file", status: "open", updatedAt: "2026-11-17T00:01:00Z" },
    { key: "review-no-time", target: "/workspace/demo/unknown.md", owner: project, mode: "file", status: "open" },
  ] });
  try {
    const { document, Event } = dom.window;
    document.querySelector('[data-route="reviews"]').click();
    await flush();
    const ids = () => [...document.querySelectorAll("[data-review-record]")].map(row => row.dataset.reviewRecord);
    const sort = document.getElementById("review-sort");
    assert.ok(sort);
    assert.deepEqual(ids(), ["review-new", "review-old", "review-no-time"]);
    sort.value = "oldest";
    sort.dispatchEvent(new Event("change"));
    assert.deepEqual(ids(), ["review-old", "review-new", "review-no-time"]);
    document.getElementById("review-reset").click();
    assert.equal(sort.value, "newest");
    assert.deepEqual(ids(), ["review-new", "review-old", "review-no-time"]);
    assert.equal(document.querySelector('[data-review-record="review-new"] time').dateTime, "2026-11-17T00:01:00Z");
  } finally { dom.window.close(); }
});


test("default launch opens Needs you while old Inbox links open the consolidated Inbox", async () => {
  for (const route of [undefined, "inbox", "conversations", "project-records"]) {
    const dom = await open({ route });
    try {
      const { document } = dom.window;
      assert.equal(document.getElementById("admission-page").hidden, Boolean(route));
      assert.equal(document.getElementById("workspace-page").hidden, !route);
      const current = route ? "inbox" : "needs-you";
      assert.equal(document.querySelector('button[data-route="' + current + '"]').getAttribute("aria-current"), "page");
      assert.equal(new URL(dom.window.location.href).searchParams.get("route"), current);
      assert.equal(document.querySelector('button[data-route="conversations"]'), null);
    } finally { dom.window.close(); }
  }
});


test("Inbox directly exposes existing notes and reports alongside agent conversations", async () => {
  const dom = await open({ route: "needs-you" });
  try {
    const { document } = dom.window;
    const inbox = [...document.querySelectorAll(".workspace-nav button")].find(button => button.getAttribute("aria-label")?.endsWith("Inbox"));
    assert.equal(inbox.getAttribute("aria-label"), "Inbox");
    inbox.click();
    await flush();
    assert.equal(new URL(dom.window.location.href).searchParams.get("route"), "inbox");
    assert.equal(document.getElementById("workspace-page").hidden, false);
    assert.equal(document.getElementById("conversations-page").hidden, false);
    assert.ok(document.getElementById("workspace-page").contains(document.getElementById("conversation-list")));
    assert.equal(document.querySelectorAll("[data-workspace-record]").length, 3);
    assert.equal(document.getElementById("admission-page").hidden, true);
    assert.equal(document.querySelector(".workspace-nav [data-route=project-records]"), null);
  } finally { dom.window.close(); }
});
