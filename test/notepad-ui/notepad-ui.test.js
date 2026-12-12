import { notepadClient } from "../../scripts/test-support/notepad-client.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const root = path.dirname(fileURLToPath(import.meta.url));
const page = fs.readFileSync(path.join(root, "../../src/notepad/index.html"), "utf8");
const script = notepadClient;

test("note deletion requires explicit modal confirmation and supports cancellation", async () => {
  const original = [
    { id: "note-a", text: "Keep this note", author: "user", status: "pending", createdAt: "2026-11-08T10:00:00Z" },
    { id: "note-b", text: "Delete this note", author: "agent", status: "done", createdAt: "2026-11-08T10:01:00Z" },
  ];
  const notes = structuredClone(original);
  const requests = [];
  const dom = new JSDOM(page.replace("__TOKEN__", "test-token"), {
    url: "http://localhost/notepad/preview?scope=tests" + "&route=notes",
    runScripts: "outside-only",
  });
  const { window } = dom;
  const response = (status, data) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
  const flush = async () => {
    for (let i = 0; i < 4; i += 1) await new Promise(resolve => setImmediate(resolve));
  };
  try {
    window.setInterval = () => 0;
    window.fetch = async (url, init = {}) => {
      const method = init.method || "GET";
      requests.push(method);
      if (method === "GET") return response(200, { notes: [...notes] });
      if (method === "DELETE") {
        const id = String(url).split("?")[0].split("/").at(-1);
        const index = notes.findIndex(note => note.id === id);
        if (index < 0) return response(404, { error: "Unknown note." });
        notes.splice(index, 1);
        return response(200, { deletedId: id });
      }
      throw new Error("Unexpected request " + method);
    };
    window.eval(script);
    await flush();
    const doc = window.document;
    assert.equal(doc.querySelectorAll(".note").length, 1, "Pending filter hides completed notes");
    doc.querySelector('[data-filter="all"]').click();
    assert.equal(doc.querySelectorAll(".note").length, 2);

    const modal = doc.getElementById("workspace-delete-dialog");
    modal.showModal = () => { modal.open = true; };
    modal.close = () => { modal.open = false; };
    doc.querySelector(".note .delete").click();
    assert.equal(modal.open, true);
    assert.match(doc.getElementById("workspace-delete-summary").textContent, /note-b/);
    assert.match(doc.getElementById("workspace-delete-warning").textContent, /history|handoff/i);
    assert.equal(requests.filter(method => method === "DELETE").length, 0);
    doc.getElementById("workspace-delete-cancel").click();
    assert.equal(modal.open, false);
    assert.equal(notes.length, 2);

    doc.querySelector(".note .delete").click();
    doc.getElementById("workspace-delete-form").dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true }));
    await flush();
    assert.equal(requests.filter(method => method === "DELETE").length, 1);
    assert.deepEqual(notes.map(note => note.id), ["note-a"]);
    assert.equal(doc.querySelectorAll(".note").length, 1);
    assert.equal(doc.querySelector("#message").textContent, "Note deleted");
    doc.querySelector('[data-filter="done"]').click();
    assert.equal(doc.querySelectorAll(".note").length, 0);
  } finally {
    window.close();
  }
});

test("inline editing saves or cancels without losing drafts during refresh", async () => {
  const original = {
    id: "note-edit", text: "Unfinished work", author: "user",
    status: "pending", createdAt: "2026-11-08T10:00:00Z",
    updatedAt: "2026-11-08T10:00:00Z",
  };
  let note = { ...original };
  const requests = [];
  const dom = new JSDOM(page.replace("__TOKEN__", "test-token"), {
    url: "http://localhost/notepad/preview?scope=edit-ui" + "&route=notes",
    runScripts: "outside-only",
  });
  const { window } = dom;
  let refresh;
  const response = (status, data) => ({ ok: status < 400, status, json: async () => data });
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  };
  try {
    window.setInterval = callback => { refresh = callback; return 0; };
    window.fetch = async (url, init = {}) => {
      const method = init.method || "GET";
      if (method === "GET") return response(200, url === "/api/notepad/scopes"
        ? { scopes: ["edit-ui"] } : { notes: [note], handoffs: [] });
      if (method === "PATCH") {
        const body = JSON.parse(init.body);
        requests.push(body);
        note = { ...note, text: body.text.trim(), updatedAt: "2026-11-12T12:00:00Z" };
        return response(200, { note });
      }
      throw new Error("Unexpected request " + method);
    };
    window.eval(script);
    await flush();
    const doc = window.document;
    doc.querySelector(".edit-note").click();
    let editor = doc.querySelector(".note-edit-input");
    assert.equal(editor.value, "Unfinished work");
    editor.value = "Discard this draft";
    editor.dispatchEvent(new window.Event("input", { bubbles: true }));
    refresh();
    await flush();
    assert.equal(doc.querySelector(".note-edit-input"), editor, "refresh preserves active editor");
    assert.equal(editor.value, "Discard this draft");
    doc.querySelector(".edit-cancel").click();
    assert.equal(doc.querySelector(".note-text").textContent, "Unfinished work");
    assert.equal(requests.length, 0);

    doc.querySelector(".edit-note").click();
    editor = doc.querySelector(".note-edit-input");
    editor.value = "  Revised unfinished work  ";
    editor.dispatchEvent(new window.Event("input", { bubbles: true }));
    doc.querySelector(".edit-save").click();
    await flush();
    assert.deepEqual(requests, [{ text: "  Revised unfinished work  " }]);
    assert.equal(doc.querySelector(".note-text").textContent, "Revised unfinished work");
    assert.equal(doc.querySelector(".note-edit-input"), null);
    assert.equal(note.id, original.id);
    assert.equal(note.status, original.status);
  } finally {
    window.close();
  }
});

test("a long notebook scrolls within the HUD and stays at its position after refresh", async () => {
  const css = fs.readFileSync(path.join(root, "../../src/notepad/style.css"), "utf8");
  const notes = Array.from({ length: 85 }, (_, i) => ({
    id: "scroll-" + i, text: "Follow up on issue " + i,
    author: "agent", status: "pending", createdAt: "2026-11-12T10:00:00Z",
  }));
  const dom = new JSDOM(page.replace("__TOKEN__", "test-token"), {
    url: "http://localhost/notepad/preview?scope=scroll-demo" + "&route=notes",
    runScripts: "outside-only",
  });
  const { window } = dom;
  let refresh;
  try {
    const sheet = window.document.createElement("style");
    sheet.textContent = css;
    window.document.head.append(sheet);
    window.setInterval = callback => { refresh = callback; return 1; };
    window.fetch = async url => ({
      ok: true, status: 200,
      json: async () => url === "/api/notepad/scopes"
        ? { scopes: ["scroll-demo"] } : { notes, handoffs: [] },
    });
    window.eval(script);
    for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));

    const list = window.document.getElementById("notes");
    assert.equal(list.children.length, 85, "every saved note stays available");
    assert.equal(list.tabIndex, 0, "the scroll region is keyboard focusable");
    assert.equal(window.getComputedStyle(list).flexGrow, "1");
    assert.equal(window.getComputedStyle(list).overflowY, "auto");
    assert.equal(window.getComputedStyle(window.document.querySelector(".hud")).height, "100dvh");

    const replace = list.replaceChildren.bind(list);
    list.replaceChildren = (...children) => {
      list.scrollTop = 0; // Simulate browser clamping when the list briefly empties.
      return replace(...children);
    };
    list.scrollTop = 240;
    refresh();
    for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(list.scrollTop, 240, "polling does not jump back to the first note");
    assert.equal(list.children.length, 85);
  } finally {
    window.close();
  }
});

test("copy buttons expose stable IDs and project-scoped references", async () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  const project = "/projects/tool owner";
  const clipboard = [];
  let copyError = false;
  const dom = new JSDOM(page.replace("__TOKEN__", "test-token"), {
    url: "http://localhost/notepad/preview?scope=" + encodeURIComponent(project) + "&route=notes",
    runScripts: "outside-only",
  });
  const { window } = dom;
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  };
  try {
    window.setInterval = () => 0;
    Object.defineProperty(window.navigator, "clipboard", {
      configurable: true,
      value: { writeText: async value => {
        if (copyError) throw new Error("denied");
        clipboard.push(value);
      } },
    });
    window.fetch = async url => ({
      ok: true, status: 200,
      json: async () => url === "/api/notepad/scopes"
        ? { scopes: [project] }
        : { notes: [{
          id, text: "Tool fails", author: "agent", status: "pending",
          createdAt: "2026-11-12T10:00:00Z",
          bugReport: { sourceScope: "/projects/caller", sourceNoteId: "source-note",
            expected: "works", actual: "fails", steps: "run tool" },
        }], handoffs: [] },
    });
    window.eval(script);
    await flush();
    const doc = window.document;
    const shortId = doc.querySelector(".note-short-id");
    assert.equal(shortId.textContent, "#550e8400");
    assert.equal(shortId.title, id);
    const copyId = doc.querySelector(".note-copy-id");
    const copyReference = doc.querySelector(".note-copy-reference");
    assert.equal(copyId.type, "button");
    assert.match(copyId.getAttribute("aria-label"), /copy.*note id/i);
    assert.match(copyReference.getAttribute("aria-label"), /copy.*reference/i);
    copyId.click();
    await flush();
    assert.deepEqual(clipboard, [id]);
    assert.match(doc.getElementById("message").textContent, /copied/i);
    copyReference.click();
    await flush();
    assert.equal(clipboard[1], "Human Review note: " + id + "\nProject: " + project);
    doc.querySelector(".note-copy-content").click();
    await flush();
    assert.equal(clipboard[2], "Tool fails\n\nExpected: works\nActual: fails\nSteps: run tool");
    copyError = true;
    copyReference.click();
    await flush();
    assert.equal(clipboard.length, 3, "a denied clipboard write cannot claim success");
    assert.match(doc.getElementById("message").textContent, /could not copy/i);
  } finally {
    window.close();
  }
});

test("notes and issue reports start collapsed and preserve independently opened cards", async () => {
  const project = "/workspace/notes";
  const notes = [
    { id: "note-a", text: "# First note\nDetailed content", author: "user",
      status: "pending", createdAt: "2026-11-08T10:00:00Z" },
    { id: "note-b", text: "Second note\nMore details", author: "agent",
      status: "done", createdAt: "2026-11-08T10:01:00Z" },
  ];
  const reports = [{ id: "report-a", text: "Incoming **failure**", author: "agent",
    status: "pending", createdAt: "2026-11-08T10:02:00Z",
    bugReport: { sourceScope: "/workspace/caller", sourceNoteId: "a",
      expected: "Works", actual: "Fails", steps: "Reproduce" } }];
  const dom = new JSDOM(page.replace("__TOKEN__", "test-token"), {
    url: "http://localhost/notepad/preview?scope=" + encodeURIComponent(project) + "&route=notes",
    runScripts: "outside-only",
  });
  const { window } = dom;
  let refresh;
  const flush = async () => {
    for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve));
  };
  try {
    window.setInterval = callback => { refresh = callback; return 1; };
    window.fetch = async url => ({
      ok: true, status: 200,
      json: async () => url === "/api/notepad/scopes" ? { scopes: [project] }
        : { notes, reports, handoffs: [] },
    });
    window.eval(script);
    await flush();
    const doc = window.document;
    doc.querySelector('[data-filter="all"]').click();
    const cards = [...doc.querySelectorAll(".note-disclosure")];
    assert.equal(cards.length, 2);
    assert.ok(cards.every(card => !card.open), "all notes start collapsed");
    assert.match(cards[0].querySelector("summary").textContent, /Second note/);
    assert.match(cards[1].querySelector("summary").textContent, /First note/);
    assert.equal(cards[0].querySelectorAll(".note-copy").length, 3);

    cards[1].open = true;
    await flush();
    assert.equal(cards[0].open, false, "other notes stay closed");
    const activeSummary = cards[1].querySelector("summary");
    activeSummary.focus();
    assert.equal(doc.activeElement, activeSummary);
    refresh();
    await flush();
    const afterRefresh = [...doc.querySelectorAll(".note-disclosure")];
    assert.equal(afterRefresh[1].open, true, "refresh preserves expanded note");
    assert.equal(doc.activeElement, afterRefresh[1].querySelector("summary"),
      "refresh restores disclosure keyboard focus");
    assert.equal(afterRefresh[0].open, false);
    afterRefresh[1].querySelector(".note-summary").click();
    afterRefresh[0].querySelector(".note-summary").click();
    await flush();
    assert.equal(afterRefresh[0].open, true);
    afterRefresh[1].querySelector(".note-summary").click();
    await flush();
    assert.equal(afterRefresh[0].open, false, "opening a record replaces the inspector");
    assert.equal(afterRefresh[1].open, true);


    doc.querySelector('[data-view="inbox"]').click();
    let inbox = doc.querySelector(".note-disclosure");
    assert.equal(inbox.open, false, "issue reports start collapsed");
    assert.match(inbox.querySelector("summary").textContent, /From caller/);
    inbox.open = true;
    await flush();
    refresh();
    await flush();
    inbox = doc.querySelector(".note-disclosure");
    assert.equal(inbox.open, true, "refresh preserves expanded report");

    doc.querySelector('[data-view="notes"]').click();
    assert.equal(doc.querySelectorAll(".note-disclosure")[1].open, true);
  } finally {
    window.close();
  }
});
