import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { JSDOM } from "jsdom";

test("workspace scopes and inspection retain original owner and existing notebook navigation", async () => {
  const first = "/projects/alpha";
  const second = "/work/alpha";
  const makeNote = (id, text) => ({ id, text, html: "<p>" + text + "</p>", author: "user", status: "pending", createdAt: "2026-11-25T00:00:00Z" });
  const projects = [
    { scope: first, notes: [makeNote("one", "First task")], reports: [], handoffs: [] },
    { scope: second, notes: [makeNote("two", "Second task")], reports: [], handoffs: [] },
  ];
  const dom = new JSDOM(fs.readFileSync(new URL("../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(first),
    runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
  try {
    window.setInterval = () => 0;
    window.fetch = async url => {
      const parsed = new URL(url, window.location.href);
      const payload = parsed.pathname.endsWith("/workspace") ? { projects } :
        parsed.pathname.endsWith("/scopes") ? { scopes: [first, second] } :
          projects.find(project => project.scope === parsed.searchParams.get("scope")) || { notes: [], reports: [], handoffs: [] };
      return { ok: true, json: async () => payload };
    };
    window.eval(fs.readFileSync(new URL("../src/notepad/client.js", import.meta.url), "utf8"));
    await flush();
    doc.querySelector('[data-route="workspace"]').click();
    await flush();
    assert.equal(doc.getElementById("workspace-page").hidden, false);
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 2);
    doc.getElementById("workspace-scope-summary").click();
    const scopes = [...doc.querySelectorAll("#workspace-scopes input[type=checkbox]")];
    assert.equal(scopes.length, 2);
    assert.notEqual(scopes[0].parentElement.textContent, scopes[1].parentElement.textContent);
    scopes[0].click();
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 2);
    doc.getElementById("workspace-scope-apply").click();
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 1);
    doc.querySelector("[data-workspace-record]").click();
    assert.match(doc.getElementById("workspace-inspector").textContent, /\/work\/alpha/);
    doc.getElementById("workspace-query").value = "missing";
    doc.getElementById("workspace-query").dispatchEvent(new window.Event("input"));
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 0);
    assert.match(doc.getElementById("workspace-results").textContent, /No matching/);
    doc.getElementById("workspace-query").value = "";
    doc.getElementById("workspace-query").dispatchEvent(new window.Event("input"));
    doc.querySelector("[data-workspace-record]").click();
    const inspected = doc.querySelector("[data-workspace-record]").dataset.workspaceRecord;
    doc.getElementById("workspace-scope-summary").click();
    doc.getElementById("workspace-all-scopes").click();
    doc.getElementById("workspace-scope-summary").click();
    const search = doc.getElementById("workspace-scope-search");
    search.value = first; search.dispatchEvent(new window.Event("input"));
    assert.equal(doc.querySelectorAll("#workspace-scopes input").length, 1);
    doc.querySelector("[data-only]").click();
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 1);
    doc.getElementById("workspace-scope-summary").click();
    doc.getElementById("workspace-all-scopes").click();
    assert.equal(doc.querySelector("[data-workspace-record][aria-pressed=true]").dataset.workspaceRecord, inspected);
    doc.getElementById("workspace-scope-summary").click();
    doc.getElementById("workspace-scope-clear").click();
    doc.getElementById("workspace-scope-close").click();
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 2);
    doc.getElementById("workspace-open-owner").click();
    await flush();
    assert.equal(doc.getElementById("notes-page").hidden, false);
    assert.equal(new URL(window.location.href).searchParams.get("scope"), second);
    assert.match(doc.getElementById("notes").textContent, /Second task/);
  } finally { window.close(); }
});

test("owner ledger retains hidden selections and confirmation cancels without mutations", async () => {
  const first = "/projects/alpha";
  const second = "/work/alpha";
  const projects = [first, second].map((scope, i) => ({
    scope, notes: [{ id: "note-" + i, text: "Task " + i, status: "pending" }], reports: [], handoffs: [],
  }));
  const dom = new JSDOM(fs.readFileSync(new URL("../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(first) + "&route=workspace",
    runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  const dialog = doc.getElementById("workspace-batch-dialog");
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; };
  let mutations = 0;
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
  try {
    window.setInterval = () => 0;
    window.fetch = async (url, init) => {
      if (init.method !== "GET") mutations++;
      const pathname = new URL(url, window.location.href).pathname;
      return { ok: true, json: async () => pathname.endsWith("/workspace") ? { projects } :
        pathname.endsWith("/scopes") ? { scopes: [first, second] } : { notes: [], reports: [], handoffs: [] } };
    };
    window.eval(fs.readFileSync(new URL("../src/notepad/client.js", import.meta.url), "utf8"));
    await flush();
    doc.querySelectorAll("[data-workspace-select]")[0].click();
    doc.querySelectorAll("[data-workspace-select]")[1].click();
    doc.getElementById("workspace-scope-summary").click();
    doc.querySelectorAll("#workspace-scopes input")[1].click();
    doc.getElementById("workspace-scope-apply").click();
    assert.match(doc.getElementById("workspace-selection-summary").textContent, /2 selected.*1 hidden/);
    const owner = [...doc.querySelectorAll("[data-workspace-owner]")].find(item => item.dataset.workspaceOwner === second);
    owner.querySelector("summary").click();
    owner.querySelector("button").click();
    assert.match(doc.getElementById("workspace-selection-summary").textContent, /1 selected/);
    doc.getElementById("workspace-undo-selection").click();
    assert.match(doc.getElementById("workspace-selection-summary").textContent, /2 selected.*1 hidden/);
    doc.getElementById("workspace-send").click();
    assert.equal(dialog.open, true);
    assert.match(doc.getElementById("workspace-batch-summary").textContent, /2 records.*2 projects.*1 hidden/);
    doc.getElementById("workspace-batch-cancel").click();
    assert.equal(dialog.open, false);
    assert.equal(mutations, 0);
    assert.match(doc.getElementById("workspace-selection-summary").textContent, /2 selected.*1 hidden/);
  } finally { window.close(); }
});
