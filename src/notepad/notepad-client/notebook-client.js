import { notebookName, renderScopeOptions, showMarkdown, recordIdentifier, noteCopyText, previewTitle, createCopyButton, createPriorityBadge, createPriorityControl, bindRecordContextMenu, priorityMenuActions } from "./record-ui.js";

function noteTagNames(note) {
  const provided = Array.isArray(note.tags) ? note.tags : [];
  const inline = [...note.text.matchAll(/(?:^|\s)#([\w-]+)/g)].map(match => match[1]);
  const seen = new Set();
  return [...provided, ...inline].map(tag => String(tag).replace(/^#/, ""))
    .filter(tag => {
      const key = tag.toLowerCase();
      if (!tag || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

function createBadge(kind, label, project) {
  const badge = document.createElement("span");
  badge.className = "note-badge badge-" + kind;
  badge.textContent = label;
  badge.title = project;
  return badge;
}


const relativeTimeFormatter = new Intl.RelativeTimeFormat(undefined, { numeric: "always" });
const ageUnits = [
  ["year", 31536000], ["month", 2592000], ["day", 86400],
  ["hour", 3600], ["minute", 60],
];

function formatNoteAge(createdAt) {
  const seconds = Math.max(0, (Date.now() - new Date(createdAt).getTime()) / 1000);
  if (seconds < 60) return "just now";
  const [unit, duration] = ageUnits.find(([, threshold]) => seconds >= threshold);
  const count = unit === "minute" || unit === "hour"
    ? Math.ceil(seconds / duration) : Math.floor(seconds / duration);
  return relativeTimeFormatter.format(-count, unit);
}

function updateRelativeTimes() {
  for (const time of document.querySelectorAll("time.note-relative-time")) {
    time.textContent = formatNoteAge(time.dateTime);
  }
}

function createDateRail(note) {
  const dateRail = document.createElement("div");
  dateRail.className = "note-date-rail";
  const created = new Date(note.createdAt);
  const date = document.createElement("time");
  date.className = "note-date";
  date.dateTime = note.createdAt;
  date.textContent = created.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  date.title = created.toLocaleDateString();
  const time = document.createElement("time");
  time.className = "note-time";
  time.dateTime = note.createdAt;
  time.textContent = created.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const caption = document.createElement("small");
  caption.textContent = "Created";
  const age = document.createElement("time");
  age.className = "note-relative-time";
  age.dateTime = note.createdAt;
  age.textContent = formatNoteAge(note.createdAt);
  age.title = created.toLocaleString();
  dateRail.append(date, time, caption, age);
  return dateRail;
}

function createTagChips(note) {
  const tags = document.createElement("span");
  tags.className = "note-tags";
  for (const tag of noteTagNames(note)) {
    const chip = document.createElement("span");
    chip.className = "note-tag";
    chip.textContent = tag;
    tags.append(chip);
  }
  return tags;
}



export function createNotebook({ token, request, preferences, showDialog, closeDialog, onRender, onRoster, onFocus, onDeleteProject, onDeleteRecord }) {
let scope = new URL(location.href).searchParams.get("scope") || "";
const endpoint = () => `/api/notepad?scope=${encodeURIComponent(scope)}`;

const projectPicker = document.getElementById("project-notebooks");
const deleteNotebook = document.getElementById("delete-notebook");
const list = document.getElementById("notes");
const input = document.getElementById("note-text");
const form = document.getElementById("capture");
const message = document.getElementById("message");
const addButton = document.getElementById("add");
const sendButton = document.getElementById("send-to-agent");
const moveButton = document.getElementById("move-notes");
const moveAllButton = document.getElementById("move-all-notes");
const movePanel = document.getElementById("move-panel");
const moveDestination = document.getElementById("move-destination");
const confirmMove = document.getElementById("confirm-move");
const selectedCount = document.getElementById("selected-count");
const reportPanel = document.getElementById("report-panel");
const reportForm = document.getElementById("report-form");
const reportDestination = document.getElementById("report-destination");
const reportProjects = document.getElementById("report-projects");
const reportPicker = document.getElementById("report-project-picker");
const filters = [...document.querySelectorAll("[data-filter]")];
const viewButtons = [...document.querySelectorAll("[data-view]")];
const capture = document.getElementById("capture");
const filterBar = document.querySelector(".filters");
const sendRow = document.querySelector(".send-row");
const empty = document.getElementById("empty");
const noteQuery = document.getElementById("notes-query");
const noteSelectFiltered = document.getElementById("notes-select-filtered");
const captureDialog = document.getElementById("capture-dialog");
const newNoteButton = document.getElementById("new-note");

let notes = [];
let reports = [];
let view = "notes";
let filter = "pending";
let updating = false;
let editingNoteId = null;
let editingDraft = "";
let savingEdit = false;
let handoffs = [];
let selectedIds = new Set();
let sending = false;
let moving = false;
let moveMode = null;
let reportingNoteId = null;
let reporting = false;
let activeReportProject = -1;
let projects = [];
let pendingSends = [];
let deletingNotebook = false;
let windowConnection;
const drafts = new Map();
const expandedNotes = new Map();

function expansionKey(scope, id) {
  return scope + ":" + id;
}


function closeReportChoices() {
  reportProjects.hidden = true;
  reportDestination.setAttribute("aria-expanded", "false");
  reportDestination.removeAttribute("aria-activedescendant");
  activeReportProject = -1;
}

function setActiveReportProject(index) {
  const options = [...reportProjects.querySelectorAll(".project-option")];
  activeReportProject = Math.max(-1, Math.min(index, options.length - 1));
  options.forEach((option, position) => {
    option.setAttribute("aria-selected", String(position === activeReportProject));
  });
  if (activeReportProject < 0) reportDestination.removeAttribute("aria-activedescendant");
  else reportDestination.setAttribute("aria-activedescendant", options[activeReportProject].id);
}

function renderReportChoices() {
  const query = reportDestination.value.toLowerCase().trim();
  const matches = projects.filter(project =>
    project !== scope && project.toLowerCase().includes(query))
    .sort((a, b) => notebookName(a).localeCompare(notebookName(b)) || a.localeCompare(b))
    .slice(0, 30);
  const options = matches.map((project, index) => {
    const option = document.createElement("button");
    option.type = "button";
    option.id = "report-project-option-" + index;
    option.className = "project-option";
    option.setAttribute("role", "option");
    const name = document.createElement("strong");
    name.textContent = notebookName(project);
    const directory = document.createElement("small");
    directory.textContent = project;
    option.append(name, directory);
    option.addEventListener("click", () => {
      reportDestination.value = project;
      reportDestination.focus();
      closeReportChoices();
    });
    return option;
  });
  reportProjects.replaceChildren(...options);
  if (!options.length) reportProjects.textContent = "No matching notebooks — enter an existing directory path.";
  setActiveReportProject(-1);
}

function renderMovePanel() {
  const destinations = projects.filter(project => project !== scope);
  renderScopeOptions(moveDestination, destinations, true);
  movePanel.hidden = !moveMode || view === "inbox";
  moveButton.disabled = !selectedIds.size || !destinations.length || sending || moving;
  moveAllButton.disabled = !notes.length || !destinations.length || sending || moving;
  moveDestination.disabled = moving;
  document.getElementById("cancel-move").disabled = moving;
  const hasNotes = moveMode === "all" ? notes.length > 0 : selectedIds.size > 0;
  confirmMove.disabled = !hasNotes || moving || sending || !destinations.includes(moveDestination.value);
}

function renderProjects() {
  const options = [...new Set([scope, ...projects])].sort((a, b) => a.localeCompare(b));
  renderScopeOptions(projectPicker, options);
  projectPicker.value = scope;
  projectPicker.title = scope;
  projectPicker.disabled = deletingNotebook || moving;
  deleteNotebook.disabled = deletingNotebook || moving || !projects.includes(scope) || !!pendingSends.length;
  deleteNotebook.title = pendingSends.length ? "Resolve prepared deliveries before deletion" : "Delete project notebook";
  onRoster();
  renderMovePanel();
  if (!reportProjects.hidden) renderReportChoices();
}


function visibleNotebookRecords() {
  const query = noteQuery.value.trim().toLowerCase();
  return (view === "inbox" ? reports : notes.filter(note => filter === "all" || note.status === filter))
    .filter(note => !query || note.text.toLowerCase().includes(query) || note.id.toLowerCase().includes(query));
}

function switchScope(next, nextFilter = "pending", nextView = "notes") {
  if (!next || next === scope) return;
  drafts.set(scope, input.value);
  scope = next;
  noteQuery.value = "";
  input.value = drafts.get(next) || "";
  notes = [];
  reports = [];
  handoffs = [];
  pendingSends = [];
  selectedIds.clear();
  editingNoteId = null;
  editingDraft = "";
  moveMode = null;
  reportingNoteId = null;
  reportPanel.hidden = true;
  closeReportChoices();
  reportForm.reset();
  filter = nextFilter;
  view = nextView;
  list.scrollTop = 0;
  const url = new URL(location.href);
  url.searchParams.set("scope", scope);
  history.replaceState(null, "", url);
  render();
  renderProjects();
  startObserving();
  void refresh();
}

function updateSelection() {
  const count = selectedIds.size;
  sendButton.disabled = !count || sending || moving;
  sendButton.textContent = count ? "Send to agent (" + count + ")" : "Send to agent";
  const visibleIds = new Set(visibleNotebookRecords().map(note => note.id));
  const visibleSelected = [...selectedIds].filter(id => visibleIds.has(id)).length;
  noteSelectFiltered.checked = visibleIds.size > 0 && visibleSelected === visibleIds.size;
  noteSelectFiltered.indeterminate = visibleSelected > 0 && !noteSelectFiltered.checked;
  noteSelectFiltered.disabled = !visibleIds.size || sending || moving;
  selectedCount.textContent = count ? count + " selected" + (count > visibleSelected ? " · " + (count - visibleSelected) + " hidden" : "") : "Select notes";
  if (!count && moveMode === "selected") moveMode = null;
  renderMovePanel();
  window.hrRecordControls?.sync();
}


function renderInlineEditor(note, text, actions, notePath, viewedScope) {
  const editor = document.createElement("textarea");
  editor.className = "note-edit-input";
  editor.setAttribute("aria-label", "Edit note");
  editor.maxLength = 4000;
  editor.rows = 4;
  editor.value = editingDraft;
  editor.disabled = savingEdit;

  const save = document.createElement("button");
  save.type = "button";
  save.className = "status edit-save";
  save.textContent = "Save";
  save.disabled = savingEdit || !editingDraft.trim();

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "status edit-cancel";
  cancel.textContent = "Cancel";
  cancel.disabled = savingEdit;
  cancel.addEventListener("click", () => {
    editingNoteId = null;
    editingDraft = "";
    render();
  });

  editor.addEventListener("input", () => {
    editingDraft = editor.value;
    save.disabled = !editingDraft.trim();
  });
  editor.addEventListener("keydown", event => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      save.click();
    }
    if (event.key === "Escape") cancel.click();
  });

  save.addEventListener("click", async () => {
    if (savingEdit || !editingDraft.trim()) return;
    savingEdit = true;
    save.disabled = true;
    cancel.disabled = true;
    editor.disabled = true;
    try {
      const result = await request("PATCH", notePath, { text: editingDraft });
      if (scope !== viewedScope) return;
      notes = notes.map(item => item.id === note.id ? result.note : item);
      editingNoteId = null;
      editingDraft = "";
      render();
      message.textContent = "Note updated";
    } catch (error) {
      if (scope === viewedScope) message.textContent = error.message;
    } finally {
      savingEdit = false;
      if (scope === viewedScope && editingNoteId === note.id) {
        save.disabled = !editingDraft.trim();
        cancel.disabled = false;
        editor.disabled = false;
      }
    }
  });

  text.replaceWith(editor);
  actions.append(save, cancel);
}

function renderReportLinks(note, body, actions) {
  const projectLink = (label, destination, destinationView = "notes") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "status " + (label === "View source" ? "view-source" : "view-report");
    button.textContent = label;
    button.addEventListener("click", () => switchScope(destination, "all", destinationView));
    actions.append(button);
  };
  if (note.bugReport) {
    const details = document.createElement("div");
    details.className = "bug-details";
    for (const [key, title] of [
      ["expected", "Expected"],
      ["actual", "Observed"],
      ["steps", "Reproduce"],
    ]) {
      const label = document.createElement("strong");
      label.textContent = title;
      const value = document.createElement("div");
      value.className = "note-markdown";
      showMarkdown(value, note.bugReportHtml?.[key], note.bugReport[key]);
      details.append(label, value);
    }
    body.append(details);
    projectLink("View source", note.bugReport.sourceScope);
  }
  for (const link of note.reportedTo || []) {
    const status = document.createElement("div");
    status.className = "report-status";
    const kind = link.status === "done" ? "done" :
      link.status === "deleted" ? "removed" : "pending";
    const label = link.status === "done" ? "Fix available — verify" :
      link.status === "deleted" ? "Report removed" : "Pending";
    status.append(createBadge(kind, label + " · " + notebookName(link.scope), link.scope));
    body.append(status);
    projectLink("View report", link.scope, link.inInbox ? "inbox" : "notes");
  }
}

function createStatusButton(note, notePath, viewedScope, inInbox) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "status";
  const isDone = note.status === "done";
  const title = isDone ? "Reopen" : note.bugReport ? "Mark fix available" : "Done";
  button.textContent = title;
  button.classList.toggle("fix-available", !!note.bugReport && !isDone);
  button.setAttribute("aria-label", title + ": " + note.text.slice(0, 70));
  button.addEventListener("click", async () => {
    button.disabled = true;
    try {
      const result = await request("PATCH", notePath, {
        status: isDone ? "pending" : "done",
      });
      if (scope !== viewedScope) return;
      const bucket = inInbox ? reports : notes;
      const updated = bucket.map(item => item.id === note.id ? result.note : item);
      if (inInbox) reports = updated;
      else notes = updated;
      render();
      message.textContent = "Saved";
    } catch (error) {
      button.disabled = false;
      message.textContent = error.message;
    }
  });
  return button;
}

function createNoteCard(note, viewedScope, inInbox, inspectedId) {
  const row = document.createElement("li");
  row.className = "note";
  row.classList.toggle("inbox-report", inInbox);
  row.append(createDateRail(note));
  if (!inInbox) {
    const choice = document.createElement("input");
    choice.type = "checkbox";
    choice.className = "note-choice";
    choice.checked = selectedIds.has(note.id);
    choice.setAttribute("aria-label", "Select note: " + note.text.slice(0, 70));
    row.classList.toggle("is-selected", choice.checked);
    choice.addEventListener("change", () => {
      if (choice.checked) selectedIds.add(note.id);
      else selectedIds.delete(note.id);
      row.classList.toggle("is-selected", choice.checked);
      updateSelection();
    });
    row.append(choice);
  }

  const disclosure = document.createElement("details");
  disclosure.className = "note-disclosure";
  disclosure.dataset.noteId = note.id;
  disclosure.dataset.scope = viewedScope;
  const key = expansionKey(viewedScope, note.id);
  disclosure.name = "notepad-record";
  disclosure.open = inspectedId === note.id;
  disclosure.addEventListener("toggle", () => {
    if (!disclosure.isConnected) return;
    expandedNotes.set(key, disclosure.open);
    if (disclosure.open) {
      for (const other of list.querySelectorAll(".note-disclosure[open]")) {
        if (other !== disclosure) {
          other.open = false;
          expandedNotes.set(expansionKey(other.dataset.scope, other.dataset.noteId), false);
        }
      }
    }
  });
  const summary = document.createElement("summary");
  summary.className = "note-summary";
  summary.addEventListener("click", () => {
    if (disclosure.open) return;
    for (const other of list.querySelectorAll(".note-disclosure[open]")) {
      if (other !== disclosure) other.open = false;
    }
  });
  const content = document.createElement("span");
  content.className = "note-summary-content";
  const title = document.createElement("span");
  title.className = "note-summary-title";
  const firstLine = note.text.trim().split(/\r?\n/, 1)[0];
  title.textContent = firstLine.replace(/^#{1,6}\s+/, "");
  title.title = firstLine;
  const tags = createTagChips(note);
  const badges = document.createElement("span");
  badges.className = "note-summary-badges";
  const priority = createPriorityBadge(note.priority);
  if (priority) badges.append(priority);
  if (note.bugReport && preferences.showSource) {
    const source = note.bugReport.sourceScope;
    badges.append(createBadge("source", "From " + notebookName(source), source));
  }
  const state = note.status === "done" ?
    (note.bugReport ? "Fix available" : "Done") : "Pending";
  if (!note.bugReport || preferences.showStatus) {
    badges.append(createBadge(note.status === "done" ? "done" : "pending",
      note.bugReport ? state + " · " + notebookName(viewedScope) : state,
      viewedScope));
  }
  if (!inInbox) {
    const receipt = [...handoffs].reverse().find(handoff => handoff.notes.some(item => item.id === note.id));
    if (receipt) badges.append(createBadge("delivery", receipt.status === "acknowledged" ? "Agent received" : "Awaiting agent", viewedScope));
  }
  const shortId = document.createElement("span");
  shortId.className = "note-short-id";
  shortId.textContent = "#" + note.id.slice(0, 8);
  shortId.title = note.id;
  content.append(title, tags, badges);
  summary.append(content, shortId);
  disclosure.append(summary);

  const body = document.createElement("div");
  body.className = "note-main";
  const text = document.createElement("div");
  text.className = "note-text note-markdown";
  showMarkdown(text, note.html, note.text);
  const byline = document.createElement("small");
  byline.textContent = note.author === "agent" ? "Agent" : "You";
  const metadata = document.createElement("div");
  metadata.className = "note-meta";
  const identifiers = document.createElement("div");
  identifiers.className = "note-identifiers";
  identifiers.append(createCopyButton("id", note.id),
    createCopyButton("reference", `Human Review note: ${note.id}\nProject: ${viewedScope}`),
    createCopyButton("content", noteCopyText(note)));
  metadata.append(byline);
  body.append(recordIdentifier(inInbox || note.bugReport ? "Report ID" : "Note ID", note.id), text, metadata);

  if (!inInbox) {
    const latest = [...handoffs].reverse().find(handoff =>
      handoff.notes.some(item => item.id === note.id));
    if (latest) {
      const delivery = document.createElement("small");
      delivery.className = "delivery-status";
      delivery.textContent = latest.status === "acknowledged" ? "Agent received" : "Awaiting agent";
      body.append(delivery);
    }
  }

  const actions = document.createElement("div");
  actions.className = "note-actions";
  actions.append(identifiers);
  renderReportLinks(note, body, actions);
  const notePath = `/api/notepad/${encodeURIComponent(note.id)}?scope=${encodeURIComponent(viewedScope)}`;

  if (editingNoteId !== note.id) {
    actions.append(createPriorityControl(note, "note-priority-" + note.id, async priority => {
      const result = await request("PATCH", notePath, { priority, expectedUpdatedAt: note.updatedAt });
      if (scope !== viewedScope) return;
      const bucket = inInbox ? reports : notes;
      const updated = bucket.map(item => item.id === note.id ? result.note : item);
      if (inInbox) reports = updated;
      else notes = updated;
      render();
      message.textContent = "Priority saved";
    }));
  }

  if (inInbox) {
    actions.append(createStatusButton(note, notePath, viewedScope, true));
    const promote = document.createElement("button");
    promote.type = "button";
    promote.className = "primary promote-report";
    promote.textContent = "Move to Notes";
    promote.addEventListener("click", async () => {
      promote.disabled = true;
      try {
        const path = `/api/notepad/reports/${encodeURIComponent(note.id)}/promote?scope=${encodeURIComponent(viewedScope)}`;
        const result = await request("POST", path);
        if (scope !== viewedScope) return;
        reports = reports.filter(item => item.id !== note.id);
        notes.push(result.note);
        view = "notes";
        filter = "all";
        render();
        message.textContent = "Report moved to Notes";
      } catch (error) {
        promote.disabled = false;
        message.textContent = error.message;
      }
    });
    actions.append(promote);
  } else if (editingNoteId === note.id) {
    renderInlineEditor(note, text, actions, notePath, viewedScope);
  } else {
    actions.append(createStatusButton(note, notePath, viewedScope, false));
    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "status edit-note";
    edit.textContent = "Edit";
    edit.disabled = editingNoteId !== null;
    edit.setAttribute("aria-label", "Edit: " + note.text.slice(0, 70));
    edit.addEventListener("click", () => {
      editingNoteId = note.id;
      editingDraft = note.text;
      render();
      list.querySelector(".note-edit-input")?.focus();
    });
    actions.append(edit);
    if (!note.bugReport) {
      const report = document.createElement("button");
      report.type = "button";
      report.className = "status report-note";
      report.textContent = "Report issue";
      report.setAttribute("aria-label", "Report issue: " + note.text.slice(0, 70));
      report.addEventListener("click", () => {
        reportingNoteId = note.id;
        closeReportChoices();
        reportForm.reset();
        document.getElementById("report-note-title").textContent = note.text;
        reportPanel.hidden = false;
        reportDestination.focus();
      });
      actions.append(report);
    }
  }
  if (editingNoteId !== note.id) {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "status delete";
    remove.textContent = inInbox ? "Delete report" : "Delete";
    remove.setAttribute("aria-label", `Delete: ${note.text.slice(0, 70)}`);
    remove.addEventListener("click", () => onDeleteRecord({
      owner: viewedScope, kind: inInbox ? "reports" : "notes", item: note,
    }, true));
    actions.append(remove);
  }
  const expanded = document.createElement("div");
  expanded.className = "note-expanded";
  const detailHeader = document.createElement("header");
  detailHeader.className = "note-detail-header";
  const close = document.createElement("button");
  close.type = "button";
  close.className = "detail-close";
  close.textContent = "×";
  close.setAttribute("aria-label", "Close record details");
  close.addEventListener("click", () => { disclosure.open = false; summary.focus(); });
  const detailTitle = document.createElement("span");
  detailTitle.textContent = "Record details";
  detailHeader.append(close, detailTitle);
  const firstBlock = text.firstElementChild;
  if (firstBlock?.textContent.trim() === previewTitle(note)) firstBlock.classList.add("note-detail-title");
  {
    const toolbar = document.createElement("div");
    toolbar.className = "hr-sticky-actions note-record-toolbar";
    detailTitle.className = "hr-sticky-record-title";
    detailTitle.textContent = previewTitle(note);
    detailTitle.title = viewedScope + " · " + note.id;
    const id = document.createElement("small");
    id.className = "note-short-id";
    id.textContent = "#" + note.id.slice(0, 8);
    id.title = note.id;
    detailHeader.append(id);
    actions.setAttribute("role", "group");
    actions.setAttribute("aria-label", "Actions for note " + note.id);
    toolbar.append(detailHeader, actions);
    expanded.append(toolbar, body);
  }
  bindRecordContextMenu(summary, () => {
    const commands = [];
    const addButton = (selector, label) => {
      const button = actions.querySelector(selector);
      if (button) commands.push({ label: label || button.textContent, disabled: button.disabled, run: () => button.click() });
    };
    addButton(".edit-note", "Edit note");
    const priority = actions.querySelector(".note-priority-field select");
    if (priority) commands.push({ label: "Priority", children: priorityMenuActions(note, value => {
      priority.value = value || "";
      priority.dispatchEvent(new Event("change", { bubbles: true }));
    }) });
    addButton("button.status:not(.edit-note,.report-note,.delete,.view-source,.view-report)");
    addButton(".promote-report");
    addButton(".note-copy-reference", "Copy reference");
    addButton(".delete");
    return commands;
  });
  disclosure.append(expanded);
  row.append(disclosure);
  return row;
}

function render() {
  const inbox = view === "inbox";
  document.getElementById("count").textContent =
    String(notes.filter(note => note.status === "pending").length);
  document.getElementById("inbox-count").textContent = String(reports.length);
  for (const button of viewButtons) {
    const active = button.dataset.view === view;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  }
  capture.hidden = inbox;
  newNoteButton.hidden = inbox;
  noteQuery.placeholder = inbox ? "Search issue reports or IDs…" : "Search notes or IDs…";
  filterBar.hidden = inbox;
  sendRow.hidden = inbox;
  reportPanel.hidden = inbox || !reportingNoteId;
  list.setAttribute("aria-label", inbox ? "Incoming issue reports" : "Saved notes list");
  for (const item of filters) {
    const active = item.dataset.filter === filter;
    item.classList.toggle("active", active);
    item.setAttribute("aria-pressed", String(active));
  }
  const knownIds = new Set(notes.map(note => note.id));
  selectedIds = new Set([...selectedIds].filter(id => knownIds.has(id)));
  updateSelection();
  const visible = visibleNotebookRecords();
  const scrollPosition = list.scrollTop;
  const focusedNoteId = document.activeElement?.matches(".note-summary")
    ? document.activeElement.parentElement.dataset.noteId : null;
  for (const disclosure of list.querySelectorAll(".note-disclosure")) {
    const key = expansionKey(disclosure.dataset.scope, disclosure.dataset.noteId);
    expandedNotes.set(key, disclosure.open);
  }
  const ordered = [...visible].reverse();
  const inspected = ordered.find(note => note.id === editingNoteId)
    || ordered.find(note => expandedNotes.get(expansionKey(scope, note.id)))
    || (!preferences.startCollapsed && !ordered.some(note => expandedNotes.has(expansionKey(scope, note.id))) ? ordered[0] : null);
  list.replaceChildren(...ordered.map(note => createNoteCard(note, scope, inbox, inspected?.id)));
  if (focusedNoteId) {
    [...list.querySelectorAll(".note-disclosure")].find(item =>
      item.dataset.noteId === focusedNoteId)?.querySelector("summary")?.focus();
  }
  empty.hidden = visible.length !== 0;
  empty.textContent = noteQuery.value.trim() ? "No matching records." : inbox ? "No incoming issue reports." : "No notes yet.";
  list.scrollTop = scrollPosition;
  window.hrRecordControls?.sync();
  onRender();
}

async function refresh() {
  if (updating) return;
  updating = true;
  const viewedScope = scope;
  try {
    const [result, available] = await Promise.all([
      request("GET", endpoint()),
      request("GET", "/api/notepad/scopes"),
    ]);
    if (scope !== viewedScope) return;
    notes = result.notes;
    reports = result.reports || [];
    handoffs = result.handoffs || [];
    pendingSends = result.pendingSends || [];
    projects = available.scopes || [];
    if (editingNoteId && !notes.some(note => note.id === editingNoteId)) {
      editingNoteId = null;
      editingDraft = "";
    }
    if (!editingNoteId) render();
    renderProjects();
    if (!editingNoteId) message.textContent = "Saved locally";
  } catch (error) {
    if (scope === viewedScope) message.textContent = error.message;
  } finally {
    updating = false;
    if (scope !== viewedScope) void refresh();
  }
}

sendButton.addEventListener("click", async () => {
  if (!selectedIds.size || sending || moving) return;
  const viewedScope = scope;
  sending = true;
  updateSelection();
  try {
    const result = await request("POST", "/api/notepad/send?scope=" + encodeURIComponent(viewedScope), {
      noteIds: [...selectedIds],
    });
    if (scope !== viewedScope) return;
    handoffs.push(result.handoff);
    selectedIds.clear();
    render();
    message.textContent = "Sent to agent — awaiting receipt";
  } catch (error) {
    message.textContent = error.message;
  } finally {
    sending = false;
    updateSelection();
  }
});

function openMovePanel(mode) {
  moveMode = mode;
  renderMovePanel();
  moveDestination.focus();
}

moveButton.addEventListener("click", () => {
  if (!moveButton.disabled) openMovePanel("selected");
});
moveAllButton.addEventListener("click", () => {
  if (!moveAllButton.disabled) openMovePanel("all");
});

moveDestination.addEventListener("change", renderMovePanel);

document.getElementById("cancel-move").addEventListener("click", () => {
  moveMode = null;
  renderMovePanel();
  moveButton.focus();
});

confirmMove.addEventListener("click", async () => {
  const destination = moveDestination.value;
  if (moving || sending || confirmMove.disabled || destination === scope) return;
  const origin = scope;
  const payload = moveMode === "all"
    ? { destination, all: true }
    : { destination, noteIds: [...selectedIds] };
  moving = true;
  updateSelection();
  renderProjects();
  try {
    const result = await request("POST", "/api/notepad/move?scope=" + encodeURIComponent(origin), payload);
    if (scope !== origin) return;
    const movedIds = new Set(result.moved.map(note => note.id));
    notes = notes.filter(note => !movedIds.has(note.id));
    selectedIds.clear();
    moveMode = null;
    render();
    await refresh();
    message.textContent = result.moved.length + " note" + (result.moved.length === 1 ? "" : "s") +
      " moved to " + notebookName(destination);
  } catch (error) {
    if (scope === origin) message.textContent = error.message;
  } finally {
    moving = false;
    updateSelection();
    renderProjects();
  }
});

reportDestination.addEventListener("focus", () => {
  reportProjects.hidden = false;
  reportDestination.setAttribute("aria-expanded", "true");
  renderReportChoices();
});
reportDestination.addEventListener("input", () => {
  reportProjects.hidden = false;
  reportDestination.setAttribute("aria-expanded", "true");
  renderReportChoices();
});
reportDestination.addEventListener("keydown", event => {
  if (event.key === "Escape") closeReportChoices();
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    if (reportProjects.hidden) reportDestination.dispatchEvent(new Event("focus"));
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const count = reportProjects.querySelectorAll(".project-option").length;
    setActiveReportProject(activeReportProject < 0 && direction < 0
      ? count - 1 : activeReportProject + direction);
  }
  if (event.key === "Enter" && !reportProjects.hidden && activeReportProject >= 0) {
    event.preventDefault();
    reportProjects.querySelectorAll(".project-option")[activeReportProject].click();
  }
});
reportPicker.addEventListener("focusout", event => {
  if (!reportPicker.contains(event.relatedTarget)) closeReportChoices();
});

document.getElementById("cancel-report").addEventListener("click", () => {
  if (reporting) return;
  reportingNoteId = null;
  closeReportChoices();
  reportPanel.hidden = true;
  reportForm.reset();
});

reportForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (reporting || !reportingNoteId) return;
  const origin = scope;
  const noteId = reportingNoteId;
  const destination = reportDestination.value.trim();
  const details = {
    noteId, destination,
    expected: document.getElementById("report-expected").value,
    actual: document.getElementById("report-actual").value,
    steps: document.getElementById("report-steps").value,
  };
  reporting = true;
  document.getElementById("send-report").disabled = true;
  document.getElementById("cancel-report").disabled = true;
  try {
    const { report } = await request("POST",
      "/api/notepad/report?scope=" + encodeURIComponent(origin), details);
    if (scope !== origin) return;
    notes = notes.map(note => note.id === noteId ? {
      ...note,
      reportedTo: [...(note.reportedTo || []).filter(link =>
        link.scope !== destination || link.noteId !== report.id),
      { scope: destination, noteId: report.id, status: report.status }],
    } : note);
    reportingNoteId = null;
    closeReportChoices();
    reportPanel.hidden = true;
    reportForm.reset();
    render();
    await refresh();
    message.textContent = "Reported to " + notebookName(destination);
  } catch (error) {
    if (scope === origin) message.textContent = error.message;
  } finally {
    reporting = false;
    document.getElementById("send-report").disabled = false;
    document.getElementById("cancel-report").disabled = false;
  }
});

newNoteButton.addEventListener("click", () => {
  document.getElementById("capture-message").textContent = "";
  showDialog(captureDialog);
  input.focus();
});
document.getElementById("capture-cancel").addEventListener("click", () => closeDialog(captureDialog));
noteQuery.addEventListener("input", render);
document.getElementById("notes-search-reset").addEventListener("click", () => { noteQuery.value = ""; render(); noteQuery.focus(); });
noteSelectFiltered.addEventListener("change", () => {
  for (const note of visibleNotebookRecords()) {
    if (noteSelectFiltered.checked) selectedIds.add(note.id);
    else selectedIds.delete(note.id);
  }
  render();
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const viewedScope = scope;
  const text = input.value.trim();
  if (!text) return;
  addButton.disabled = true;
  try {
    const result = await request("POST", endpoint(), { text, author: "user" });
    if (scope !== viewedScope) return;
    notes.push(result.note);
    input.value = "";
    noteQuery.value = "";
    filter = "pending";
    if (captureDialog.open) closeDialog(captureDialog);
    render();
    message.textContent = "Saved";
    newNoteButton.focus();
  } catch (error) {
    message.textContent = error.message;
    document.getElementById("capture-message").textContent = error.message;
  } finally {
    addButton.disabled = false;
  }
});

input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
    event.preventDefault();
    form.requestSubmit();
  }
});
for (const item of filters) item.addEventListener("click", () => {
  filter = item.dataset.filter;
  list.scrollTop = 0;
  render();
});
for (const button of viewButtons) button.addEventListener("click", () => {
  if (view === button.dataset.view) return;
  view = button.dataset.view;
  if (view === "inbox") {
    reportingNoteId = null;
    closeReportChoices();
    reportForm.reset();
  }
  list.scrollTop = 0;
  render();
});

projectPicker.addEventListener("change", () => switchScope(projectPicker.value));

deleteNotebook.addEventListener("click", () => {
  if (deletingNotebook || moving || pendingSends.length) return;
  onDeleteProject({ scope, notes, reports, handoffs }, true);
});

document.getElementById("popout").addEventListener("click", () => {
  const windowName = "human-review-notepad:" + encodeURIComponent(scope);
  const popup = window.open(location.href, windowName, "popup,width=440,height=740,resizable=yes");
  if (!popup) message.textContent = "Allow popups to open the compact window.";
});

/**
 * Register this live browser window with the shared server. An agent's next
 * "notes open" requests focus through this connection instead of opening a
 * duplicate. The connection closes when the window closes.
 */
async function observeWindow(viewedScope, signal) {
  while (!signal.aborted) {
    try {
      const response = await fetch("/api/notepad/window/connect?scope=" + encodeURIComponent(viewedScope), {
        headers: { "x-human-review-token": token },
        cache: "no-store",
        signal,
      });
      if (!response.ok || !response.body) return;
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let pending = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decoder.decode(value, { stream: true });
        let index;
        while ((index = pending.indexOf("\n")) !== -1) {
          const line = pending.slice(0, index).trim();
          pending = pending.slice(index + 1);
          if (!signal.aborted && line) {
            const event = JSON.parse(line);
            if (event.event === "focus") {
              if (event.scope && event.scope !== scope) switchScope(event.scope);
              onFocus(event);
              window.focus();
            }
          }
        }
      }
    } catch {
      if (signal.aborted) return;
    }
    if (!signal.aborted) await new Promise(resolve => setTimeout(resolve, 600));
  }
}

function startObserving() {
  if (typeof ReadableStream === "undefined" || typeof TextDecoder === "undefined") return;
  windowConnection?.abort();
  windowConnection = new AbortController();
  void observeWindow(scope, windowConnection.signal);
}

window.addEventListener("pagehide", () => windowConnection?.abort(), { once: true });
function start() {
startObserving();
refresh();
setInterval(() => {
  if (!document.hidden) {
    refresh();
    updateRelativeTimes();
  }
}, 2500);
}

/* The workspace views are projections of the existing scoped Notepad records. */
function renderSettingsPreview(settingsSection) {
  const target = document.getElementById(settingsSection === "notepad"
    ? "settings-note-preview" : settingsSection === "inbox" ? "settings-report-preview" : "");
  if (!target) return;
  const incoming = settingsSection === "inbox";
  const note = (incoming ? reports : notes).reduce((latest, item) =>
    !latest || item.createdAt > latest.createdAt ? item : latest, null);
  if (!note) {
    target.textContent = incoming ? "No incoming reports to preview." : "Add a note to preview its layout.";
    return;
  }
  const wrapper = document.createElement("div");
  wrapper.className = "settings-record-preview";
  if (preferences.showDate) wrapper.append(createDateRail(note));
  const card = document.createElement("div");
  card.className = "settings-record-card";
  const heading = document.createElement("strong");
  heading.textContent = previewTitle(note);
  card.append(heading);
  if (preferences.showTags && noteTagNames(note).length) card.append(createTagChips(note));
  if (incoming) {
    const badges = document.createElement("div");
    badges.className = "note-summary-badges";
    if (preferences.showSource) {
      badges.append(createBadge("source", "From " + notebookName(note.bugReport.sourceScope),
        note.bugReport.sourceScope));
    }
    if (preferences.showStatus) {
      badges.append(createBadge(note.status === "done" ? "done" : "pending",
        (note.status === "done" ? "Fix available" : "Pending") + " · " + notebookName(scope), scope));
    }
    card.append(badges);
  }
  wrapper.append(card);
  target.replaceChildren(wrapper);
}


function removeProject(owner) {
  drafts.delete(owner);
  projects = projects.filter(item => item !== owner);
  if (scope !== owner) return;
  input.value = "";
  notes = [];
  reports = [];
  handoffs = [];
  selectedIds.clear();
  if (projects.length) switchScope(projects[0]);
  else { render(); renderProjects(); }
}
function removeRecord(record) {
  if (scope !== record.owner) return;
  notes = notes.filter(item => item.id !== record.item.id);
  reports = reports.filter(item => item.id !== record.item.id);
  selectedIds.delete(record.item.id);
  render();
}
function resetExpansion() {
  expandedNotes.clear();
  const cards = [...list.querySelectorAll(".note-disclosure")];
  for (const [index, card] of cards.entries()) card.open = !preferences.startCollapsed && index === 0;
}
return { start, render, refresh, renderProjects, switchScope, renderSettingsPreview, removeProject, removeRecord, resetExpansion,
  get scope() { return scope; }, get projects() { return projects; }, get reports() { return reports; },
  get view() { return view; }, set view(value) { view = value; },
  set deleting(value) { deletingNotebook = value; } };

}
