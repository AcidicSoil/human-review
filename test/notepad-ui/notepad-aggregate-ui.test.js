import { notepadClient } from "../../scripts/test-support/notepad-client.mjs";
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
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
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
    window.eval(notepadClient);
    await flush();
    doc.querySelector('.all-projects').click();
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
    assert.equal(doc.getElementById("notes-page").hidden, true);
    assert.equal(doc.getElementById("workspace-page").hidden, false);
    assert.equal(new URL(window.location.href).searchParams.get("route"), "project-records");
    assert.equal(new URL(window.location.href).searchParams.get("scope"), second);
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 1);
    assert.match(doc.getElementById("workspace-results").textContent, /Second task/);
    assert.equal(doc.getElementById("workspace-delete-project").hidden, false);
  } finally { window.close(); }
});

test("owner ledger retains hidden selections and confirmation cancels without mutations", async () => {
  const first = "/projects/alpha";
  const second = "/work/alpha";
  const projects = [first, second].map((scope, i) => ({
    scope, notes: [{ id: "note-" + i, text: "Task " + i, status: "pending" }], reports: [], handoffs: [],
  }));
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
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
    window.eval(notepadClient);
    await flush();
    assert.equal(doc.getElementById("workspace-extra-controls"), null);
    assert.ok(doc.getElementById("workspace-ledger").contains(doc.getElementById("workspace-scope-filter")));
    const project = doc.getElementById("workspace-bulk-project");
    const bulk = doc.getElementById("workspace-select-project");
    project.value = first;
    project.dispatchEvent(new window.Event("change"));
    bulk.click();
    assert.equal(doc.querySelectorAll("[data-workspace-select]:checked").length, 1);
    project.value = second;
    project.dispatchEvent(new window.Event("change"));
    bulk.click();
    assert.equal(doc.querySelectorAll("[data-workspace-select]:checked").length, 2);
    bulk.click();
    assert.equal(doc.querySelectorAll("[data-workspace-select]:checked").length, 1);
    assert.equal(JSON.parse(doc.querySelector("[data-workspace-select]:checked").dataset.workspaceSelect)[0], first);
    doc.getElementById("workspace-clear-selection").click();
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

test("approved Notepad opens as an inbox-first grouped master-detail view", async () => {
  const owner = "/projects/alpha";
  const projects = [{ scope: owner, notes: [{ id: "one", text: "First task", status: "pending", createdAt: "2026-11-25T00:00:00Z" }, { id: "two", text: "Second task", status: "done", createdAt: "2026-11-25T01:00:00Z" }], reports: [], handoffs: [] }];
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(owner) + "&route=notepad", runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  try {
    window.setInterval = () => 0;
    window.fetch = async url => ({ ok: true, json: async () => String(url).endsWith("/workspace") ? { projects } : String(url).endsWith("/scopes") ? { scopes: [owner] } : projects[0] });
    window.eval(notepadClient);
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(doc.getElementById("workspace-page").hidden, false);
    assert.equal(doc.getElementById("workspace-title").textContent, "Project records");
    assert.equal(doc.getElementById("workspace-inspector").hidden, true);
    assert.equal(doc.querySelectorAll("#workspace-results > section").length, 1);
    assert.equal(doc.querySelector("#workspace-results .record-band").textContent.trim(), "alpha · 2");
    const grouping = doc.getElementById("workspace-note-grouping");
    grouping.value = "status";
    grouping.dispatchEvent(new window.Event("change"));
    assert.equal(doc.querySelectorAll("#workspace-results > section").length, 2);
    doc.querySelector("[data-workspace-record]").click();
    assert.equal(doc.getElementById("workspace-inspector").hidden, false);
    assert.equal(doc.querySelector("[data-workspace-select]").checked, false);
    doc.querySelector("#workspace-inspector .detail-close").click();
    assert.equal(doc.getElementById("workspace-inspector").hidden, true);
  } finally { window.close(); }
});

test("group names appear only for assigned groups in headers, details and selectors", async () => {
  const owner = "/projects/abpt";
  const makeNote = (id, groupId) => ({ id, groupId, text: id, author: "user", status: "pending", createdAt: "2026-11-25T00:00:00Z" });
  const projects = [
    { scope: owner, groups: [{ id: "design", name: "Design decisions" }], notes: [makeNote("Named note", "design"), makeNote("Loose note", null)], reports: [], handoffs: [] },
    { scope: "/projects/other", groups: [], notes: [makeNote("Other note", null)], reports: [], handoffs: [] },
  ];
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(owner) + "&route=notepad", runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
  try {
    window.setInterval = () => 0;
    window.fetch = async url => ({ ok: true, json: async () => String(url).endsWith("/workspace") ? { projects } : String(url).endsWith("/scopes") ? { scopes: projects.map(p => p.scope) } : projects[0] });
    for (const dialog of doc.querySelectorAll("dialog")) {
      dialog.showModal = () => { dialog.open = true; };
      dialog.close = () => { dialog.open = false; };
    }
    window.eval(notepadClient);
    await flush();
    const headers = [...doc.querySelectorAll("#workspace-results .record-band")].map(el => el.textContent.replace(/\s+/g, " ").trim());
    assert.deepEqual(headers, ["abpt · 2", "Design decisions · 1", "other · 1"]);
    const projectsInView = [...doc.querySelectorAll("#workspace-results > section")];
    assert.equal(projectsInView.length, 2);
    const nested = projectsInView[0].querySelector(":scope > section > .record-band");
    assert.equal(nested.textContent.replace(/\s+/g, " ").trim(), "Design decisions · 1");
    assert.equal(projectsInView[0].querySelectorAll(":scope > .workspace-aggregate-row").length, 1);
    assert.equal(projectsInView[1].querySelectorAll("section").length, 0);
    const groupHeader = nested;
    groupHeader.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    const rename = [...doc.querySelectorAll('[role="menuitem"]')].find(item => item.textContent === "Rename");
    assert.ok(rename, "Group right-click must expose Rename");
    assert.deepEqual([...doc.querySelectorAll(".record-context-menu [role=menuitem]")].map(item => item.textContent), ["Rename", "Remove group"]);
    assert.equal(groupHeader.getAttribute("aria-expanded"), "false");
    rename.click();
    assert.equal(doc.getElementById("workspace-group-dialog").open, true);
    doc.getElementById("workspace-group-cancel").click();

    const loose = [...doc.querySelectorAll("[data-workspace-record]")].find(el => el.textContent.includes("Loose note"));
    loose.click();
    const membership = doc.querySelector(".note-group-membership");
    assert.equal(membership.querySelector("span"), null);
    membership.querySelector("button").click();
    const destination = doc.getElementById("workspace-group-destination");
    assert.equal(destination.options[0].textContent, "");
    assert.equal(destination.options[0].value, "");
    assert.equal(destination.options[1].textContent, "Design decisions");
    assert.equal(destination.value, "");
    doc.getElementById("workspace-group-cancel").click();
    const named = [...doc.querySelectorAll("[data-workspace-record]")].find(el => el.textContent.includes("Named note"));
    named.click();
    assert.equal(doc.querySelector(".note-group-membership span").textContent, "Group: Design decisions");
    doc.getElementById("workspace-capture").click();
    const capture = doc.getElementById("workspace-capture-group");
    assert.equal(capture.options[0].textContent, "");
    assert.equal(capture.options[0].value, "");
    assert.doesNotMatch(doc.body.textContent, /Ungrouped/);
  } finally { window.close(); }
});

test("project bulk selection rejects oversized batches without partial selection", async () => {
  const owner = "/projects/large";
  const projects = [{ scope: owner, notes: Array.from({ length: 101 }, (_, i) => ({
    id: "note-" + i, text: "Task " + i, status: "pending", createdAt: "2026-11-25T00:00:00Z",
  })), reports: [], handoffs: [] }];
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(owner) + "&route=notepad",
    runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  try {
    window.setInterval = () => 0;
    window.fetch = async url => ({
      ok: true,
      json: async () => String(url).endsWith("/workspace") ? { projects } :
        String(url).endsWith("/scopes") ? { scopes: [owner] } : projects[0],
    });
    window.eval(notepadClient);
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
    doc.getElementById("workspace-bulk-project").value = owner;
    doc.getElementById("workspace-bulk-project").dispatchEvent(new window.Event("change"));
    assert.equal(doc.getElementById("workspace-read-status").textContent, "Workspace loaded");
    assert.equal(doc.getElementById("workspace-select-project").disabled, false);
    doc.getElementById("workspace-select-project").click();
    assert.equal(doc.querySelectorAll("[data-workspace-select]:checked").length, 0);
    assert.match(doc.getElementById("workspace-project-selection-message").textContent, /100 notes/);
    assert.equal(doc.getElementById("workspace-select-project").checked, false);
  } finally { window.close(); }
});

test("empty workspace offers the current project for its first note", async () => {
  const owner = "/projects/new-notebook";
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(owner) + "&route=notepad",
    runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  try {
    window.setInterval = () => 0;
    window.fetch = async url => ({ ok: true, json: async () =>
      String(url).endsWith("/workspace") ? { projects: [] } :
      String(url).endsWith("/scopes") ? { scopes: [] } : { notes: [], reports: [], handoffs: [] } });
    const dialog = doc.getElementById("workspace-note-dialog");
    dialog.showModal = () => { dialog.open = true; };
    window.eval(notepadClient);
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(doc.getElementById("workspace-read-status").textContent, "Workspace loaded");
    doc.getElementById("workspace-capture").click();
    assert.equal(doc.getElementById("workspace-note-owner").value, owner);
    assert.equal(doc.getElementById("workspace-note-text").disabled, false);
    assert.match(doc.getElementById("workspace-note-owner").selectedOptions[0].textContent, /new notebook/i);
  } finally { window.close(); }
});

test("Needs you opens submission review without a redundant sidebar destination", async () => {
  const first = "/projects/alpha", second = "/projects/beta";
  const note = (id, text, status, attention) => ({ id, text, status, attention, createdAt: "2026-11-25T00:00:00Z" });
  const projects = [
    { scope: first, notes: [note("a", "Approve rollout", "pending", "approval"), note("b", "Ordinary approval documentation", "pending"), note("c", "Old question", "done", "question")], reports: [], handoffs: [] },
    { scope: second, notes: [note("d", "Which option?", "pending", "question"), note("e", "Choose API", "pending", "decision")], reports: [], handoffs: [] },
  ];
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(first) + "&route=needs-you", runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  try {
    window.setInterval = () => 0;
    window.fetch = async url => ({ ok: true, json: async () => String(url).endsWith("/workspace") ? { projects } :
      String(url).endsWith("/scopes") ? { scopes: [first, second] } : projects[0] });
    window.eval(notepadClient);
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(doc.getElementById("admission-page").hidden, false);
    assert.equal(doc.getElementById("workspace-page").hidden, true);
    assert.equal(doc.getElementById("admission-title").textContent, "Needs you");
    assert.equal(doc.querySelector('button[data-route="needs-you"]').getAttribute("aria-current"), "page");
    assert.ok(doc.querySelector('[data-route="needs-you"] #admission-count'));
    for (const removed of ["workspace", "notepad", "handoffs", "admission", "inbox", "project-records"]) {
      assert.equal(doc.querySelector('[data-route="' + removed + '"]'), null);
    }
    doc.querySelector("#sidebar-brand-toggle").click();
    doc.querySelector("#projects-toggle").click();
    doc.querySelector('.project-shortcut[title="' + second + '"]').click();
    for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve));
    assert.equal(doc.getElementById("workspace-page").hidden, false);
    assert.equal(doc.getElementById("admission-page").hidden, true);
    assert.equal(doc.getElementById("workspace-title").textContent, "Project records");
    assert.equal(new URL(window.location.href).searchParams.get("route"), "project-records");
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 2);
    assert.ok([...doc.querySelectorAll("[data-workspace-record]")].every(row => JSON.parse(row.dataset.workspaceRecord)[0] === second));
    doc.querySelector(".all-projects").click();
    assert.equal(doc.querySelectorAll("[data-workspace-record]").length, 5);
  } finally { window.close(); }
});

const makeSavedGroupNote=(id,text)=>({id,text,status:"pending",author:"agent",createdAt:"2026-12-01T00:00:00Z"});
const flushSavedGroup=()=>new Promise(resolve=>setImmediate(resolve));

test("saved review group filters exact notes and associated project controls", async () => {
  const a="/approved/a/demo",b="/approved/b/demo",c="/approved/other";
  const projects=[{scope:a,notes:[makeSavedGroupNote("a1","Group note A"),makeSavedGroupNote("a2","Unrelated same project")],groups:[],reports:[],handoffs:[]},{scope:b,notes:[makeSavedGroupNote("b1","Group note B")],groups:[],reports:[],handoffs:[]},{scope:c,notes:[makeSavedGroupNote("c1","Unrelated other project")],groups:[],reports:[],handoffs:[]}];
  const shared={id:"shared",name:"Shared approved notes",members:[{owner:a,noteId:"a1"},{owner:b,noteId:"b1"}]};
  let savedReviewGroups=[shared];
  const dom=new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html",import.meta.url),"utf8"),{url:"http://localhost/notepad/test?scope="+encodeURIComponent(a)+"&route=notepad",runScripts:"outside-only"});
  const {window}=dom,doc=window.document;
  try {
    window.setInterval=()=>0;
    window.fetch=async url=>({ok:true,json:async()=>String(url).endsWith("/workspace")?{projects,savedReviewGroups}:String(url).endsWith("/scopes")?{scopes:[a,b,c]}:projects[0]});
    window.eval(notepadClient);await flushSavedGroup();
    const filter=doc.getElementById("workspace-review-group-filter");
    assert.ok(filter);
    const choose=value=>{filter.value=value;filter.dispatchEvent(new window.Event("change"));};
    const names=()=>[...doc.querySelectorAll("#workspace-results [data-workspace-record]")].map(row=>row.textContent);
    const roster=()=>[...doc.querySelectorAll("#notebook-project-list button[title]")].map(button=>button.title);
    choose(shared.id);
    assert.equal(names().length,2);assert.ok(names().every(name=>name.includes("Group note")));
    assert.deepEqual(roster(),[a,b]);
    doc.getElementById("workspace-scope-summary").click();
    assert.deepEqual([...doc.querySelectorAll("#workspace-scopes input")].map(input=>input.value),[a,b]);
    doc.getElementById("workspace-scope-close").click();
    const bulk=doc.getElementById("workspace-bulk-project");
    assert.deepEqual([...bulk.options].map(option=>option.value),["",a,b]);
    bulk.value=a;bulk.dispatchEvent(new window.Event("change"));doc.getElementById("workspace-select-project").click();
    assert.equal(doc.getElementById("workspace-selection-summary").textContent,"1 selected");
    doc.querySelector('#notebook-project-list button[title="'+a+'"]').click();
    assert.equal(names().length,1);assert.match(names()[0],/Group note A/);
    assert.equal(doc.getElementById("workspace-delete-project").hidden,true);
    choose("");
    assert.equal(names().length,4);assert.deepEqual(roster(),[a,b,c]);
    assert.equal(doc.getElementById("workspace-selection-summary").textContent,"0 selected");
    choose(shared.id);
    savedReviewGroups=[{...shared,name:"Renamed approved group"}];
    doc.getElementById("workspace-refresh").click();await flushSavedGroup();
    assert.equal(filter.value,shared.id);assert.match(filter.selectedOptions[0].textContent,/Renamed approved group/);
    savedReviewGroups=[];
    doc.getElementById("workspace-refresh").click();await flushSavedGroup();
    assert.equal(filter.value,"");assert.equal(names().length,4);
  } finally {window.close();}
});

test("priority is visible on the record face and editable or clearable in details", async () => {
  const scope = "/projects/priority";
  const note = { id: "priority-note", text: "Priority task", status: "pending", priority: "high", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" };
  const project = { scope, notes: [note], reports: [], handoffs: [] };
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), {
    url: "http://localhost/notepad/test?scope=" + encodeURIComponent(scope) + "&route=workspace", runScripts: "outside-only",
  });
  const { window } = dom;
  const doc = window.document;
  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setImmediate(resolve)); };
  try {
    window.setInterval = () => 0;
    window.fetch = async (url, init = {}) => {
      if (init.method === "PATCH") {
        const body = JSON.parse(init.body);
        assert.equal(body.expectedUpdatedAt, note.updatedAt);
        note.priority = body.priority;
        return { ok: true, json: async () => ({ note }) };
      }
      return { ok: true, json: async () => String(url).endsWith("/workspace") ? { projects: [project] } : String(url).endsWith("/scopes") ? { scopes: [scope] } : project };
    };
    window.eval(notepadClient);
    await flush();
    const badge = () => doc.querySelector("[data-workspace-record] .note-priority");
    assert.equal(badge()?.textContent, "High");
    const row = doc.querySelector("[data-workspace-record]");
    row.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
    assert.equal(doc.getElementById("workspace-inspector").hidden, true, "Right-click must not open details");
    assert.equal(row.getAttribute("aria-pressed"), "false");
    const labels = () => [...doc.querySelectorAll(".record-context-menu [role=menuitem]")].map(item => item.textContent);
    assert.deepEqual(labels(), ["Edit note", "Priority", "Change group", "Done", "Send to agent", "Copy reference", "Delete note"]);
    const priority = () => [...doc.querySelectorAll(".record-context-menu [role=menuitem]")].find(item => item.textContent === "Priority");
    priority().click();
    const urgent = [...doc.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === "Urgent");
    assert.ok(urgent, "Note right-click must expose priority choices");
    urgent.click();
    await flush();
    assert.equal(badge()?.textContent, "Urgent");
    const updatedRow = doc.querySelector("[data-workspace-record]");
    updatedRow.dispatchEvent(new window.KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }));
    priority().click();
    const high = [...doc.querySelectorAll('[role="menuitemradio"]')].find(item => item.textContent === "High");
    assert.ok(high, "Keyboard must open the same menu");
    high.click();
    await flush();
    assert.equal(badge()?.textContent, "High");

    doc.querySelector("[data-workspace-record]").click();
    let select = doc.getElementById("workspace-priority");
    assert.equal(select.value, "high");
    select.value = "urgent";
    select.dispatchEvent(new window.Event("change"));
    await flush();
    assert.equal(badge()?.textContent, "Urgent");
    select = doc.getElementById("workspace-priority");
    select.value = "";
    select.dispatchEvent(new window.Event("change"));
    await flush();
    assert.equal(badge(), null);
  } finally { window.close(); }
});
