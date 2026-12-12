import { aggregateElement, notebookName, recordIdentifier, aggregateRecordLabel, aggregateDisplayStatus, showMarkdown, aggregateKey, aggregateNotePath, createCopyButton, noteCopyText, createPriorityControl } from "./record-ui.js";

export function createInspector({ getProjects, getGroups, request, handlers }) {
function renderAggregateInspector(record, isOpen) {
  const inspector = document.getElementById("workspace-inspector");
  inspector.replaceChildren();
  inspector.hidden = !isOpen || !record;
  if (!record) {
    inspector.append(aggregateElement("p", "Select a record."));
    return;
  }
  const close = aggregateElement("button", "×", "detail-close");
  close.type = "button";
  close.setAttribute("aria-label", "Close record details");
  close.addEventListener("click", () => {
    handlers.close();
    inspector.hidden = true;
    const selected = document.querySelector("[data-workspace-record][aria-pressed=true]");
    selected?.setAttribute("aria-pressed", "false");
    selected?.focus();
  });
  const header = aggregateElement("header", undefined, "inspector-header");
  header.append(close, aggregateElement("span", "Record details"), aggregateElement("span", undefined, "toolbar-spacer"));
  const body = aggregateElement("div", undefined, "inspector-body");
  const article = aggregateElement("article");
  const meta = aggregateElement("div", undefined, "inspector-meta");
  meta.append(aggregateElement("strong", notebookName(record.owner)), aggregateElement("small", record.owner), aggregateElement("small", record.item.createdAt ? new Date(record.item.createdAt).toLocaleString() : ""));
  meta.append(recordIdentifier(({ notes: "Note ID", reports: "Report ID", handoffs: "Handoff ID" })[record.kind], record.item.id));
  article.append(aggregateElement("h2", aggregateRecordLabel(record)), meta);
  body.append(article);
  const footer = aggregateElement("footer", undefined, "inspector-footer");
  footer.append(aggregateElement("span", ({pending:"Pending",sent:"Saved for agent retrieval",done:"Completed"})[aggregateDisplayStatus(record)]), aggregateElement("span", undefined, "toolbar-spacer"));
  inspector.append(header, body, footer);
  if (record.kind === "handoffs") {
    for (const note of record.item.notes) article.append(aggregateElement("p", note.text));
  } else {
    const content = aggregateElement("div", undefined, "workspace-inspector-content");
    showMarkdown(content, record.item.html, record.item.text);
    if (content.firstElementChild?.textContent.trim() === aggregateRecordLabel(record)) content.firstElementChild.remove();
    article.append(content);
  }
  const linkedActions = [];
  if (record.item.bugReport) {
    article.append(aggregateElement("h3", "Source project"),
      aggregateElement("p", record.item.bugReport.sourceScope));
    linkedActions.push(aggregateLinkButton("View source note", record.item.bugReport.sourceScope, record.item.bugReport.sourceNoteId));
    for (const field of ["expected", "actual", "steps"]) {
      article.append(aggregateElement("h3", field), aggregateElement("p", record.item.bugReport[field]));
    }
  }
  for (const link of record.item.reportedTo || []) {
    article.append(aggregateElement("p", "Reported to " + link.scope + " · " + link.status));
    linkedActions.push(aggregateLinkButton("View report: " + notebookName(link.scope), link.currentScope || link.scope, link.noteId));
  }
  const open = aggregateElement("button", "Open owner notebook", "primary");
  open.type = "button";
  open.id = "workspace-open-owner";
  open.addEventListener("click", () => {
    handlers.openOwner(record);
  });
  const actions = aggregateElement("div", undefined, "inspector-extra-actions");
  actions.append(open, ...linkedActions);
  if (window.hrArtifacts) {
    const attach = aggregateElement("button", "Attach artifact", "status");
    attach.type = "button";
    attach.addEventListener("click", () => window.hrArtifacts.attach(record.owner, { type: record.kind === "reports" ? "report" : record.kind === "handoffs" ? "handoff" : "note", id: record.item.id }));
    actions.append(attach);
  }
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Actions for record " + record.item.id);
  const identity = aggregateElement("div", undefined, "hr-sticky-identity");
  const label = aggregateElement("span", notebookName(record.owner) + " · " + aggregateRecordLabel(record));
  label.title = record.owner + " · " + record.item.id;
  const id = aggregateElement("small", "#" + record.item.id.slice(0, 8));
  id.title = record.item.id;
  identity.append(label, id);
  const toolbar = aggregateElement("div", undefined, "inspector-record-toolbar");
  toolbar.append(identity, actions);
  header.after(toolbar);
  if (record.kind === "notes") {
    const membership = aggregateElement("div", undefined, "note-group-membership");
    const group = getGroups(record.owner).find(item => item.id === record.item.groupId);
    if (group) membership.append(aggregateElement("span", "Group: " + group.name));
    const change = aggregateElement("button", "Change group", "status");
    change.type = "button";
    change.addEventListener("click", () => handlers.group(record));
    membership.append(change);
    actions.append(membership);
    const edit = aggregateElement("button", "Edit note", "status");
    edit.type = "button";
    edit.addEventListener("click", () => handlers.edit(record));
    header.append(edit);
    const send = aggregateElement("button", "Send to agent", "primary");
    send.type = "button";
    send.id = "workspace-send-one";
    send.dataset.record = aggregateKey(record);
    send.disabled = !handlers.canSend(record);
    send.addEventListener("click", () => handlers.send(record));
    footer.append(send);
  }
  if (record.kind !== "handoffs") {
    const fields = aggregateElement("div", undefined, "record-control-fields");
    fields.append(createPriorityControl(record.item, "workspace-priority", async priority => {
      await request("PATCH", aggregateNotePath(record), { priority, expectedUpdatedAt: record.item.updatedAt });
      await handlers.refresh();
    }));
    renderAttentionControl(fields, record);
    toolbar.append(fields);
    renderAggregateNoteActions(actions, record, header, toolbar);
  } else {
    const status = aggregateElement("small");
    status.setAttribute("role", "status");
    actions.append(createCopyButton("content", record.item.notes.map(noteCopyText).join("\n\n"), status));
    toolbar.append(status);
  }
  window.hrRecordControls?.sync();
}

function renderAttentionControl(article, record) {
  const field = aggregateElement("label", undefined, "inspector-attention");
  field.append(aggregateElement("span", "Needs you"));
  const select = aggregateElement("select");
  select.id = "workspace-attention";
  select.append(new Option("No attention needed", ""), new Option("Approval required", "approval"),
    new Option("Unanswered question", "question"), new Option("Decision needed", "decision"));
  select.value = record.item.attention || "";
  select.disabled = record.item.status === "done";
  field.append(select);
  const status = aggregateElement("span");
  status.setAttribute("role", "status");
  field.append(status);
  select.addEventListener("change", async () => {
    select.disabled = true;
    try {
      await request("PATCH", aggregateNotePath(record), { attention: select.value || null, expectedUpdatedAt: record.item.updatedAt });
      await handlers.refresh();
    } catch (error) {
      select.value = record.item.attention || "";
      status.textContent = error.message;
      select.disabled = false;
    }
  });
  article.append(field);
}

function aggregateLinkButton(label, owner, id) {
  const button = aggregateElement("button", label, "status");
  button.type = "button";
  const project = getProjects().find(item => item.scope === owner && [...item.notes, ...item.reports].some(note => note.id === id)) ||
    getProjects().find(item => [...item.notes, ...item.reports].some(note => note.id === id));
  const kind = project?.notes.some(item => item.id === id) ? "notes" : "reports";
  const item = project?.[kind].find(item => item.id === id);
  button.disabled = !item;
  button.addEventListener("click", () => {
    handlers.openLinked({ owner: project.scope, kind, item });
  });
  return button;
}

function renderAggregateNoteActions(inspector, record, header, toolbar) {
  const status = aggregateElement("p");
  status.setAttribute("role", "status");
  const fallback = aggregateElement("textarea");
  fallback.readOnly = true;
  fallback.hidden = true;
  fallback.setAttribute("aria-label", "Manual copy text");
  inspector.append(createCopyButton("id", record.item.id, status, fallback),
    createCopyButton("reference", `Human Review note: ${record.item.id}\nProject: ${record.owner}`, status, fallback),
    createCopyButton("content", noteCopyText(record.item), status, fallback));
  const done = record.item.status === "done";
  const change = aggregateElement("button", done ? "Reopen" : record.item.bugReport ? "Mark fix available" : "Done", "status");
  change.type = "button";
  change.addEventListener("click", async () => {
    change.disabled = true;
    try {
      await request("PATCH", aggregateNotePath(record), { status: done ? "pending" : "done" });
      await handlers.refresh();
      document.getElementById("workspace-read-status").textContent = "Status saved in " + record.owner;
    } catch (error) { status.textContent = error.message; change.disabled = false; }
  });
  header.append(change);
  if (record.kind === "notes" || record.kind === "reports") {
    const remove = aggregateElement("button", record.kind === "reports" ? "Delete report" : "Delete note", "status delete");
    remove.type = "button";
    remove.addEventListener("click", () => handlers.remove(record));
    inspector.append(remove);
  }
  if (record.kind === "reports") {
    const promote = aggregateElement("button", "Move to Notes", "status");
    promote.type = "button";
    promote.addEventListener("click", async () => {
      promote.disabled = true;
      try {
        const result = await request("POST", "/api/notepad/reports/" + encodeURIComponent(record.item.id) + "/promote?scope=" + encodeURIComponent(record.owner), {});
        handlers.inspect({ owner: record.owner, kind: "notes", item: result.note });
        await handlers.refresh();
      } catch (error) { status.textContent = error.message; promote.disabled = false; }
    });
    inspector.append(promote);
  } else if (!record.item.bugReport) {
    const report = aggregateElement("button", "Report issue", "status");
    report.type = "button";
    report.addEventListener("click", () => handlers.report(record));
    inspector.append(report);
  }
  toolbar.append(status, fallback);
}


return { render: renderAggregateInspector };
}
