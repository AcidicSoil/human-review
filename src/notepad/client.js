let scope = new URL(location.href).searchParams.get("scope") || "";
const token = document.body.dataset.token;
const endpoint = () => `/api/notepad?scope=${encodeURIComponent(scope)}`;

const projectPicker = document.getElementById("project-notebooks");
const deleteNotebook = document.getElementById("delete-notebook");
const notebookConfirm = document.getElementById("notebook-delete-confirm");
const confirmNotebookDeletion = document.getElementById("confirm-delete-notebook");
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

let notes = [];
let reports = [];
let view = "notes";
let filter = "pending";
let updating = false;
let confirmingDeleteId = null;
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
let confirmingNotebookDelete = false;
let notebookDeleteExpected = null;
let pendingSends = [];
let deletingNotebook = false;
let windowConnection;
const drafts = new Map();
const expandedNotes = new Map();
let workspaceProjects = [];
let workspaceSelectedScopes = null;
let workspaceInspected = null;
let workspaceLoaded = false;
let workspaceLoading = false;
let workspaceVisible = [];
const workspaceSelection = new Map();
const workspaceOpenOwners = new Set();
const workspaceUncertain = new Set();
const workspaceSendOperations = new Map();
let workspaceLastRemoved = null;
let workspaceBatch = null;
let workspaceBusy = false;
let workspaceReadFailed = false;
let reviewsLoading = false;
let workspaceSavedViews = [];
const workspaceRows = new Map();
let projectScopeOpen = false;
let projectScopePending = null;
let projectScopeRosterSignature = "";
let projectScopeQuery = "";
let projectScopeAnimation = null;
let projectScopeAnnounceTimer = 0;
const projectScopePanel = document.getElementById("workspace-scope-panel");
const projectScopeTrigger = document.getElementById("workspace-scope-summary");
const projectScopeNative = typeof projectScopePanel.showPopover === "function";
const projectScopeReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)") ?? { matches: true };
if (projectScopeNative) projectScopePanel.setAttribute("popover", "manual");


const workspace = document.querySelector(".hud");
const workspaceLinks = [...document.querySelectorAll("[data-route]")];
const settingsLinks = [...document.querySelectorAll("[data-settings-view]")];
const settingsInputs = [...document.querySelectorAll("[data-pref]")];
const SETTINGS_KEY = "human-review-notepad.ui";
const preferences = {
  showDate: true, showTags: true, startCollapsed: true, showSource: true, showStatus: true,
  ...readPreferences(),
};
const initialRoute = new URL(location.href).searchParams.get("route") || "notes";
let route = initialRoute === "inbox" ? "notes" : initialRoute;
if (initialRoute === "inbox") view = "inbox";
let settingsSection = "appearance";
let activityKind = "all";
let overviewSignature = "";

function readPreferences() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"); }
  catch { return {}; }
}

function expansionKey(scope, id) {
  return scope + ":" + id;
}

function notebookName(value) {
  return value.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || value;
}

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

function renderScopeOptions(select, values, placeholder = false) {
  const options = placeholder ? ["", ...values] : values;
  const installed = [...select.options].map(option => option.value);
  if (installed.length === options.length && installed.every((value, index) => value === options[index])) return;
  const names = values.map(notebookName);
  const previous = select.value;
  select.replaceChildren();
  for (const value of options) {
    const option = document.createElement("option");
    option.value = value;
    const name = notebookName(value);
    option.textContent = !value ? "Choose project" :
      names.indexOf(name) !== names.lastIndexOf(name) ? name + " — " + value : name;
    option.title = value;
    select.append(option);
  }
  select.value = options.includes(previous) ? previous : options[0] || "";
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
  deleteNotebook.disabled = deletingNotebook || moving || !projects.includes(scope);
  notebookConfirm.hidden = !confirmingNotebookDelete;
  document.getElementById("notebook-delete-name").textContent = scope;
  const counts = document.getElementById("notebook-delete-counts");
  counts.textContent = notebookDeleteExpected ? notebookDeleteExpected.notes + " notes · " +
    notebookDeleteExpected.reports + " reports · " + notebookDeleteExpected.handoffs + " handoffs." : "";
  confirmNotebookDeletion.disabled = deletingNotebook || !!pendingSends.length;
  if (pendingSends.length) counts.textContent += " Resolve prepared deliveries before deletion.";
  renderMovePanel();
  if (!reportProjects.hidden) renderReportChoices();
}

function switchScope(next, nextFilter = "pending", nextView = "notes") {
  if (!next || next === scope) return;
  drafts.set(scope, input.value);
  scope = next;
  input.value = drafts.get(next) || "";
  notes = [];
  reports = [];
  handoffs = [];
  pendingSends = [];
  selectedIds.clear();
  confirmingDeleteId = null;
  editingNoteId = null;
  editingDraft = "";
  confirmingNotebookDelete = false;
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
  selectedCount.textContent = count ? count + " selected" : "Select notes";
  if (!count && moveMode === "selected") moveMode = null;
  renderMovePanel();
}

async function request(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: {
      "x-human-review-token": token,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
  });
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error || "Request failed.");
    error.status = response.status;
    throw error;
  }
  return payload;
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

function showMarkdown(element, html, raw) {
  if (!html) {
    element.textContent = raw;
  } else if (typeof element.setHTML === "function") {
    element.setHTML(html);
  } else {
    // The API sanitizes this HTML with an allowlist before returning it.
    element.innerHTML = html;
  }
}

function createBadge(kind, label, project) {
  const badge = document.createElement("span");
  badge.className = "note-badge badge-" + kind;
  badge.textContent = label;
  badge.title = project;
  return badge;
}

function renderReportLinks(note, body) {
  const projectLink = (label, destination, destinationView = "notes") => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "status " + (label === "View source" ? "view-source" : "view-report");
    button.textContent = label;
    button.addEventListener("click", () => switchScope(destination, "all", destinationView));
    body.append(button);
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

function createCopyButton(kind, value, feedback = message, fallbackContainer = null) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "note-copy note-copy-" + kind;
  const isId = kind === "id";
  button.textContent = isId ? "⧉ ID" : "⧉ Ref";
  button.title = isId ? "Copy full note ID" : "Copy project-scoped note reference";
  button.setAttribute("aria-label", isId ? "Copy full note ID" : "Copy project-scoped reference");
  button.addEventListener("click", async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      feedback.textContent = isId ? "Note ID copied" : "Note reference copied";
    } catch {
      feedback.textContent = "Could not copy — check clipboard permissions";
      if (fallbackContainer) {
        fallbackContainer.hidden = false;
        fallbackContainer.value = value;
        fallbackContainer.focus();
        fallbackContainer.select();
        feedback.textContent = "Clipboard denied. Copy the selected text manually.";
      }
    }
  });
  return button;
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

function createNoteCard(note, viewedScope, inInbox) {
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
  disclosure.open = (expandedNotes.get(key) ?? !preferences.startCollapsed) ||
    editingNoteId === note.id || confirmingDeleteId === note.id;
  disclosure.addEventListener("toggle", () => {
    if (!disclosure.isConnected) return;
    expandedNotes.set(key, disclosure.open);
  });
  const summary = document.createElement("summary");
  summary.className = "note-summary";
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
    createCopyButton("reference", `Human Review note: ${note.id}\nProject: ${viewedScope}`));
  metadata.append(byline, identifiers);
  body.append(text, metadata);
  renderReportLinks(note, body);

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
  const notePath = `/api/notepad/${encodeURIComponent(note.id)}?scope=${encodeURIComponent(viewedScope)}`;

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
  } else if (confirmingDeleteId === note.id) {
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.className = "status";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => {
      confirmingDeleteId = null;
      render();
    });
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "status delete confirm";
    confirm.textContent = "Delete now";
    confirm.setAttribute("aria-label", `Confirm delete: ${note.text.slice(0, 70)}`);
    confirm.addEventListener("click", async () => {
      confirm.disabled = true;
      try {
        const result = await request("DELETE", notePath);
        if (scope !== viewedScope) return;
        notes = notes.filter(item => item.id !== result.deletedId);
        confirmingDeleteId = null;
        render();
        message.textContent = "Note deleted";
      } catch (error) {
        confirm.disabled = false;
        message.textContent = error.message;
      }
    });
    actions.append(cancel, confirm);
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
      confirmingDeleteId = null;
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
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "status delete";
    remove.textContent = "Delete";
    remove.setAttribute("aria-label", `Delete: ${note.text.slice(0, 70)}`);
    remove.addEventListener("click", () => {
      confirmingDeleteId = note.id;
      render();
    });
    actions.append(remove);
  }
  const expanded = document.createElement("div");
  expanded.className = "note-expanded";
  expanded.append(body, actions);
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
  const visible = inbox ? reports : notes.filter(note => filter === "all" || note.status === filter);
  const scrollPosition = list.scrollTop;
  const focusedNoteId = document.activeElement?.matches(".note-summary")
    ? document.activeElement.parentElement.dataset.noteId : null;
  for (const disclosure of list.querySelectorAll(".note-disclosure")) {
    const key = expansionKey(disclosure.dataset.scope, disclosure.dataset.noteId);
    expandedNotes.set(key, disclosure.open);
  }
  list.replaceChildren(...[...visible].reverse().map(note => createNoteCard(note, scope, inbox)));
  if (focusedNoteId) {
    [...list.querySelectorAll(".note-disclosure")].find(item =>
      item.dataset.noteId === focusedNoteId)?.querySelector("summary")?.focus();
  }
  empty.hidden = visible.length !== 0;
  empty.textContent = inbox ? "No incoming issue reports." : "No notes yet.";
  list.scrollTop = scrollPosition;
  renderWorkspace();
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
    filter = "pending";
    render();
    message.textContent = "Saved";
    input.focus();
  } catch (error) {
    message.textContent = error.message;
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
  confirmingNotebookDelete = true;
  notebookDeleteExpected = { notes: notes.length, reports: reports.length, handoffs: handoffs.length };
  renderProjects();
  confirmNotebookDeletion.focus();
});

document.getElementById("cancel-delete-notebook").addEventListener("click", () => {
  confirmingNotebookDelete = false;
  renderProjects();
  deleteNotebook.focus();
});

confirmNotebookDeletion.addEventListener("click", async () => {
  if (!confirmingNotebookDelete || deletingNotebook) return;
  const removedScope = scope;
  deletingNotebook = true;
  renderProjects();
  try {
    await request("DELETE", "/api/notepad/scope?scope=" + encodeURIComponent(removedScope), { expected: notebookDeleteExpected });
    drafts.delete(removedScope);
    input.value = "";
    projects = projects.filter(item => item !== removedScope);
    confirmingNotebookDelete = false;
    notes = [];
    reports = [];
    handoffs = [];
    selectedIds.clear();
    confirmingDeleteId = null;
    const next = projects[0];
    if (next) switchScope(next);
    else {
      input.value = "";
      render();
      renderProjects();
      void refresh();
    }
    message.textContent = "Project notebook deleted";
  } catch (error) {
    message.textContent = error.message;
    confirmingNotebookDelete = false;
    void refresh();
  } finally {
    deletingNotebook = false;
    renderProjects();
  }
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
              window.focus();
            }
          }
        }
      }
    } catch (error) {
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
startObserving();
refresh();
setInterval(() => {
  if (!document.hidden) {
    refresh();
    updateRelativeTimes();
  }
}, 2500);


/* The workspace views are projections of the existing scoped Notepad records. */
function previewTitle(note) {
  return note.text.trim().split(/\r?\n/, 1)[0].replace(/^#{1,6}\s+/, "");
}

function openFromOverview(note, incoming) {
  route = "notes";
  view = incoming ? "inbox" : "notes";
  if (!incoming) {
    filter = "all";
  }
  expandedNotes.set(expansionKey(scope, note.id), true);
  const url = new URL(location.href);
  url.searchParams.set("route", incoming ? "inbox" : "notes");
  history.pushState(null, "", url);
  render();
}

function overviewItem(note, incoming) {
  const item = document.createElement("li");
  item.className = incoming === null ? "task-item" : "report-item";
  const title = document.createElement("strong");
  title.textContent = previewTitle(note);
  const details = document.createElement("small");
  details.textContent = incoming === null
    ? (note.author === "agent" ? "Agent" : "You") + " · " + note.status
    : "From " + notebookName(note.bugReport.sourceScope) + " · " +
      (note.status === "done" ? "Fix available" : "Pending");
  const action = document.createElement("button");
  action.type = "button";
  action.textContent = incoming === null ? "View note" : "View report";
  action.addEventListener("click", () => openFromOverview(note, incoming === true));
  item.append(title, details, action);
  return item;
}

function renderOverviews() {
  const signature = JSON.stringify([
    scope,
    ...notes.map(note => [note.id, note.status, note.text, note.updatedAt]),
    ...reports.map(report => [report.id, report.status, report.text, report.updatedAt]),
  ]);
  if (signature === overviewSignature) return;
  overviewSignature = signature;

  const pending = notes.filter(note => note.status === "pending");
  const completed = notes.filter(note => note.status === "done");
  document.getElementById("task-pending-count").textContent = String(pending.length);
  document.getElementById("task-done-count").textContent = String(completed.length);
  for (const [id, items] of [
    ["task-pending-list", pending],
    ["task-done-list", completed],
  ]) {
    const target = document.getElementById(id);
    target.replaceChildren(...[...items].reverse().map(note => overviewItem(note, null)));
    if (!items.length) {
      const emptyItem = document.createElement("li");
      emptyItem.className = "empty";
      emptyItem.textContent = "Nothing here yet.";
      target.append(emptyItem);
    }
  }

  const owned = [
    ...reports.map(note => ({ note, incoming: true })),
    ...notes.filter(note => note.bugReport).map(note => ({ note, incoming: false })),
  ];
  document.getElementById("report-received-count").textContent = String(owned.length);
  document.getElementById("report-pending-count").textContent =
    String(owned.filter(item => item.note.status === "pending").length);
  document.getElementById("report-done-count").textContent =
    String(owned.filter(item => item.note.status === "done").length);
  const reportList = document.getElementById("reports-list");
  reportList.replaceChildren(...owned.reverse().map(item =>
    overviewItem(item.note, item.incoming)));
  document.getElementById("reports-empty").hidden = owned.length !== 0;
}


function renderSettingsPreview() {
  if (route !== "settings") return;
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

function renderWorkspace() {
  const activeRoute = route === "notes" && view === "inbox" ? "inbox" : route;
  for (const link of workspaceLinks) {
    if (link.dataset.route === activeRoute) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const aggregate = route === "workspace" || route === "handoffs";
  for (const key of ["workspace", "notes", "tasks", "reports", "reviews", "settings"]) {
    document.getElementById(key + "-page").hidden = key !== (aggregate ? "workspace" : route);
  }
  projectPicker.hidden = aggregate || route === "reviews";
  if (!aggregate) closeWorkspaceScope(false);
  document.getElementById("workspace-scope-filter").hidden = !aggregate;
  if (aggregate && !workspaceLoaded && !workspaceLoading) {
    if (route === "handoffs") document.getElementById("workspace-kind").value = "handoffs";
    void refreshAggregate();
  }
  document.getElementById("sidebar-inbox-count").textContent = String(reports.length);
  workspace.classList.toggle("hide-date-rail", !preferences.showDate);
  workspace.classList.toggle("hide-note-tags", !preferences.showTags);
  for (const input of settingsInputs) input.checked = preferences[input.dataset.pref];
  for (const link of settingsLinks) {
    if (link.dataset.settingsView === settingsSection) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }
  for (const key of ["appearance", "notepad", "inbox", "workflow"]) {
    document.getElementById("settings-" + key).hidden = key !== settingsSection;
  }
  renderOverviews();
  renderSettingsPreview();
}

function applyAggregateRouteKind(target) {
  const kind = document.getElementById("workspace-kind");
  if (target === "handoffs" && route !== "handoffs") activityKind = kind.value;
  if (target === "handoffs") kind.value = "handoffs";
  else if (route === "handoffs") kind.value = activityKind;
}

function navigateWorkspace(target) {
  closeWorkspaceScope(false);
  applyAggregateRouteKind(target);
  if (target === "inbox") {
    route = "notes";
    view = "inbox";
  } else {
    route = target;
    if (target === "notes") view = "notes";
  }
  const url = new URL(location.href);
  url.searchParams.set("route", target);
  history.pushState(null, "", url);
  render();
  if ((target === "handoffs" || target === "workspace") && workspaceLoaded) renderAggregateRecords();
  if (target === "workspace" || target === "handoffs") {
    if (workspaceLoaded) void refreshAggregate();
  }
  if (target === "reviews") void refreshReviews();
}

for (const link of workspaceLinks) {
  link.addEventListener("click", () => navigateWorkspace(link.dataset.route));
}
for (const link of settingsLinks) {
  link.addEventListener("click", () => {
    settingsSection = link.dataset.settingsView;
    renderWorkspace();
  });
}
for (const input of settingsInputs) {
  input.addEventListener("change", () => {
    preferences[input.dataset.pref] = input.checked;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences)); }
    catch { message.textContent = "Settings could not be saved in this browser."; }
    if (input.dataset.pref === "startCollapsed") expandedNotes.clear();
    render();
  });
}
window.addEventListener("popstate", () => {
  closeWorkspaceScope(false);
  const target = new URL(location.href).searchParams.get("route") || "notes";
  applyAggregateRouteKind(target);
  route = target === "inbox" ? "notes" : target;
  view = target === "inbox" ? "inbox" : "notes";
  render();
  if ((target === "workspace" || target === "handoffs") && workspaceLoaded) void refreshAggregate();
  if (target === "reviews") void refreshReviews();
});

function aggregateElement(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function aggregateScopeLabel(owner) {
  const name = notebookName(owner);
  return workspaceProjects.filter(project => notebookName(project.scope) === name).length > 1
    ? name + " — " + owner : name;
}

const projectScopeById = id => document.getElementById(id);
function projectScopeButton(id, label, action, className = "status") {
  const button = aggregateElement("button", label, className);
  button.type = "button";
  button.id = id;
  button.addEventListener("click", action);
  return button;
}

function projectScopeRoster() {
  return workspaceProjects.map(project => project.scope);
}
function projectScopeCommitted() {
  return new Set(workspaceSelectedScopes ?? projectScopeRoster());
}
function projectScopeLabel() {
  if (!workspaceLoaded && workspaceLoading) return "Loading projects…";
  if (!workspaceLoaded && workspaceReadFailed) return "Projects unavailable";
  const selected = projectScopeCommitted();
  if (workspaceSelectedScopes === null) return "All projects";
  if (!selected.size) return "No projects selected";
  if (selected.size === 1) return aggregateScopeLabel([...selected][0]);
  return selected.size + " projects";
}
function updateAggregateScopeSummary() {
  const label = projectScopeLabel();
  projectScopeTrigger.firstElementChild.textContent = label;
  projectScopeTrigger.setAttribute("aria-label", "Project scope: " + label);
}
function projectScopePosition() {
  if (!projectScopeOpen) return;
  const r = projectScopeTrigger.getBoundingClientRect();
  const w = projectScopePanel.offsetWidth;
  const h = projectScopePanel.offsetHeight;
  const right = r.right + 16;
  const left = Math.max(12, Math.min(right, innerWidth - w - 12));
  const top = Math.max(12, Math.min(r.top - 8, innerHeight - h - 12));
  projectScopePanel.style.left = left + "px";
  projectScopePanel.style.top = top + "px";
}
function projectScopeCommit(ids, all = false) {
  if (workspaceLoading || workspaceReadFailed) return;
  const known = new Set(projectScopeRoster());
  if ([...ids].some(id => !known.has(id))) return;
  const next = new Set(ids);
  workspaceSelectedScopes = all || (known.size > 0 && next.size === known.size) ? null : next;
  closeWorkspaceScope(false);
  updateAggregateScopeSummary();
  renderAggregateRecords();
  projectScopeTrigger.focus();
}
function projectScopeSetPending(ids) {
  if (workspaceLoading || workspaceReadFailed) return;
  projectScopePending = new Set(ids);
  renderScopeRows();
}
function projectScopeToggle(owner, checked) {
  const ids = new Set(projectScopePending);
  checked ? ids.add(owner) : ids.delete(owner);
  projectScopeSetPending(ids);
}
function projectScopeClear() {
  projectScopeSetPending([]);
}
function projectScopeMatches() {
  const query = projectScopeQuery.trim().toLocaleLowerCase();
  return projectScopeRoster().filter(owner => !query || owner.toLocaleLowerCase().includes(query) || notebookName(owner).toLocaleLowerCase().includes(query));
}
function projectScopeProjectText(owner) {
  const text = aggregateElement("span", undefined, "workspace-scope-project-text");
  text.append(aggregateElement("strong", notebookName(owner)), aggregateElement("small", owner));
  return text;
}
function projectScopeRow(owner, selected, disabled) {
  const id = encodeURIComponent(owner);
  const row = aggregateElement("div", undefined, "workspace-scope-row");
  row.dataset.owner = owner;
  row.dataset.member = String(selected.has(owner));
  const checkbox = aggregateElement("input");
  checkbox.type = "checkbox";
  checkbox.id = "workspace-scope-check-" + id;
  checkbox.name = "project-scope";
  checkbox.value = owner;
  checkbox.checked = selected.has(owner);
  checkbox.disabled = disabled;
  checkbox.addEventListener("change", () => projectScopeToggle(owner, checkbox.checked));
  const label = aggregateElement("label", undefined, "workspace-scope-check");
  label.htmlFor = checkbox.id;
  label.append(checkbox);
  label.classList.add("workspace-scope-check-full");
  label.append(projectScopeProjectText(owner));
  const shortcut = projectScopeButton("workspace-scope-only-" + id, "Only", () => projectScopeCommit([owner]));
  shortcut.dataset.only = owner;
  shortcut.disabled = disabled;
  shortcut.setAttribute("aria-label", "Only " + notebookName(owner) + " — " + owner);
  row.append(label, shortcut);
  return row;
}
function renderScopeRows() {
  if (!projectScopeOpen) return;
  const list = projectScopeById("workspace-scopes");
  if (!list) return;
  const focused = document.activeElement?.id;
  const scroll = list.scrollTop;
  const selected = projectScopePending;
  const matches = projectScopeMatches();
  const disabled = workspaceLoading || workspaceReadFailed;
  const hidden = [...selected].filter(id => !matches.includes(id)).length;
  list.replaceChildren(...matches.map(owner => projectScopeRow(owner, selected, disabled)));
  if (!matches.length) list.append(aggregateElement("p", workspaceLoading ? "Loading projects…" : workspaceReadFailed ? "Project roster unavailable. Retry to continue." : "No matching projects. Clear search to see all projects.", "workspace-scope-empty"));
  list.scrollTop = scroll;
  const count = projectScopeById("workspace-scope-count");
  count.textContent = "Staged: " + selected.size + " of " + projectScopeRoster().length + " projects" + (hidden ? " · " + hidden + " hidden by search" : "") + (!selected.size ? " · No projects selected" : "");
  projectScopeById("workspace-scope-matches").textContent = matches.length + " matching projects";
  projectScopeById("workspace-all-scopes").disabled = disabled;
  projectScopeById("workspace-all-scopes").setAttribute("aria-pressed", String(workspaceSelectedScopes === null));
  if (projectScopeById("workspace-scope-clear")) projectScopeById("workspace-scope-clear").disabled = disabled;
  const apply = projectScopeById("workspace-scope-apply");
  if (apply) {
    apply.disabled = disabled;
    apply.textContent = "Apply " + selected.size + (selected.size === 1 ? " project" : " projects");
  }
  const warning = projectScopeById("workspace-scope-warning");
  warning.hidden = !disabled;
  warning.textContent = workspaceLoading ? "Refreshing project roster. Your selection is retained." : "Could not load projects. Your selection is retained.";
  projectScopeById("workspace-scope-retry").hidden = !workspaceReadFailed;
  if (focused && focused !== "workspace-scope-search" && projectScopeById(focused) && !projectScopeById(focused).disabled && projectScopePanel.contains(projectScopeById(focused))) projectScopeById(focused).focus();
  projectScopePosition();
}
function renderAggregateScopes() {
  updateAggregateScopeSummary();
  if (!projectScopeOpen) return;
  const signature = JSON.stringify(projectScopeRoster());
  if (signature !== projectScopeRosterSignature && !workspaceLoading) {
    projectScopePending = new Set([...projectScopePending].filter(owner => projectScopeRoster().includes(owner)));
    projectScopeById("workspace-scope-roster-change").textContent = "Project roster changed. Review your selection before applying.";
    projectScopeRosterSignature = signature;
  }
  renderScopeRows();
}
function projectScopeBuild() {
  const title = aggregateElement("h2", "Project scope");
  title.id = "workspace-scope-title";
  const top = aggregateElement("div", undefined, "workspace-scope-top");
  top.append(title, projectScopeButton("workspace-scope-close", "Cancel", () => closeWorkspaceScope(true)));
  const help = aggregateElement("p", "Stage a set, then apply. Only and All switch immediately.", "workspace-scope-help");
  const actions = aggregateElement("div", undefined, "workspace-scope-actions");
  actions.append(projectScopeButton("workspace-all-scopes", "All projects", () => projectScopeCommit(projectScopeRoster(), true)));
  actions.append(projectScopeButton("workspace-scope-clear", "Clear selection", projectScopeClear));
  const search = aggregateElement("search", undefined, "workspace-scope-search");
  const searchLabel = aggregateElement("label", "Search projects");
  searchLabel.htmlFor = "workspace-scope-search";
  const field = aggregateElement("input");
  field.type = "search";
  field.id = "workspace-scope-search";
  field.name = "project-search";
  field.placeholder = "Name or project path";
  field.spellcheck = false;
  field.autocapitalize = "none";
  field.value = projectScopeQuery;
  field.addEventListener("input", () => {
    projectScopeQuery = field.value;
    renderScopeRows();
    clearTimeout(projectScopeAnnounceTimer);
    projectScopeAnnounceTimer = setTimeout(() => {
      if (projectScopeOpen) projectScopeById("workspace-scope-announcement").textContent = projectScopeById("workspace-scope-matches").textContent;
    }, 250);
  });
  const searchLine = aggregateElement("div", undefined, "workspace-scope-actions");
  const clear = projectScopeButton("workspace-scope-clear-search", "Clear", () => {
    projectScopeQuery = "";
    field.value = "";
    renderScopeRows();
    field.focus();
  });
  clear.setAttribute("aria-label", "Clear search");
  searchLine.append(field, clear);
  const matches = aggregateElement("small");
  matches.id = "workspace-scope-matches";
  const announcement = aggregateElement("div", "", "sr-only");
  announcement.id = "workspace-scope-announcement";
  announcement.setAttribute("role", "status");
  search.append(searchLabel, searchLine, matches, announcement);
  const list = aggregateElement("div");
  list.id = "workspace-scopes";
  const warning = aggregateElement("p", "", "workspace-scope-help");
  warning.id = "workspace-scope-warning";
  warning.setAttribute("role", "status");
  const roster = aggregateElement("p", "", "workspace-scope-help");
  roster.id = "workspace-scope-roster-change";
  roster.setAttribute("role", "status");
  const retry = projectScopeButton("workspace-scope-retry", "Retry project roster", () => void refreshAggregate());
  const footer = aggregateElement("div", undefined, "workspace-scope-footer");
  const count = aggregateElement("div");
  count.id = "workspace-scope-count";
  count.setAttribute("role", "status");
  const endActions = aggregateElement("div", undefined, "workspace-scope-actions");
  endActions.append(projectScopeButton("workspace-scope-done", "Cancel", () => closeWorkspaceScope(true)), projectScopeButton("workspace-scope-apply", "Apply", () => projectScopeCommit(projectScopePending), "primary"));
  footer.append(count, endActions);
  projectScopePanel.replaceChildren(top, help, actions, search, warning, retry, roster, list, footer);
  renderScopeRows();
}
function openWorkspaceScope(pointer = false) {
  if (projectScopeOpen || projectScopeTrigger.closest("[hidden]") || document.querySelector("dialog[open]")) return;
  projectScopeOpen = true;
  projectScopeQuery = "";
  projectScopePending = projectScopeCommitted();
  projectScopeRosterSignature = JSON.stringify(projectScopeRoster());
  projectScopePanel.dataset.input = pointer ? "pointer" : "keyboard";
  projectScopePanel.hidden = false;
  if (projectScopeNative) projectScopePanel.showPopover();
  projectScopeTrigger.setAttribute("aria-expanded", "true");
  projectScopeBuild();
  projectScopePosition();
  if (pointer && !projectScopeReducedMotion.matches && typeof projectScopePanel.animate === "function") {
    projectScopeAnimation = projectScopePanel.animate([{ transform: "scale(.97)" }, { transform: "scale(1)" }], { duration: 150, easing: "cubic-bezier(0.23,1,0.32,1)" });
  }
  projectScopeById("workspace-scope-search").focus();
}
function cancelScopeMotion() {
  projectScopeAnimation?.cancel();
  projectScopeAnimation = null;
}
function closeWorkspaceScope(restore = false) {
  if (!projectScopeOpen) return;
  projectScopeOpen = false;
  clearTimeout(projectScopeAnnounceTimer);
  cancelScopeMotion();
  if (projectScopeNative && projectScopePanel.matches(":popover-open")) projectScopePanel.hidePopover();
  projectScopePanel.hidden = true;
  projectScopePending = null;
  projectScopeTrigger.setAttribute("aria-expanded", "false");
  if (restore && !projectScopeTrigger.closest("[hidden]")) projectScopeTrigger.focus();
}

function aggregateRecordLabel(record) {
  return record.kind === "handoffs"
    ? "Handoff · " + record.item.notes.length + " notes"
    : previewTitle(record.item);
}

function aggregateRecords(project) {
  const query = document.getElementById("workspace-query").value.trim().toLowerCase();
  const kind = document.getElementById("workspace-kind").value;
  const status = document.getElementById("workspace-status").value;
  return ["notes", "reports", "handoffs"].flatMap(type => project[type].map(item => ({
    owner: project.scope, kind: type, item,
  }))).filter(record => {
    const done = ["done", "acknowledged"].includes(record.item.status);
    return (kind === "all" || kind === record.kind || (kind === "reports" && !!record.item.bugReport))
      && (status === "all" || (status === "done") === done)
      && (!query || [record.owner, aggregateRecordLabel(record), record.item.text || ""].join(" ").toLowerCase().includes(query));
  });
}

function aggregateKey(record) {
  return JSON.stringify([record.owner, record.kind, record.item.id]);
}

function renderAggregateRecords() {
  const result = document.getElementById("workspace-results");
  const all = workspaceProjects
    .filter(project => workspaceSelectedScopes === null || workspaceSelectedScopes.has(project.scope))
    .flatMap(aggregateRecords);
  const grouping = document.getElementById("workspace-group").value;
  const sort = document.getElementById("workspace-sort").value;
  all.sort((a, b) => sort === "title"
    ? aggregateRecordLabel(a).localeCompare(aggregateRecordLabel(b))
    : (sort === "newest" ? -1 : 1) * (a.item.createdAt || "").localeCompare(b.item.createdAt || ""));
  const byGroup = new Map();
  for (const record of all) {
    const group = grouping === "project" ? record.owner : grouping === "type" ? record.kind : "All records";
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(record);
  }
  const groups = [...byGroup].map(([owner, records]) => ({ owner, records }));
  if (grouping === "project") groups.sort((a, b) => a.owner.localeCompare(b.owner));
  const records = groups.flatMap(group => group.records);
  workspaceVisible = records;
  const inspected = records.find(record => aggregateKey(record) === workspaceInspected) || records[0];
  const displayedInspection = inspected ? aggregateKey(inspected) : null;
  workspaceInspected ??= displayedInspection;
  const active = document.activeElement;
  const sections = new Map([...result.querySelectorAll(":scope > section")].map(section => [section.dataset.group, section]));
  const nextRows = new Map();
  for (const group of groups) {
    const section = sections.get(group.owner) || aggregateElement("section");
    section.dataset.group = group.owner;
    if (!section.firstChild) section.append(aggregateElement("h3"));
    section.firstChild.textContent = grouping === "project" ? aggregateScopeLabel(group.owner) : group.owner;
    for (const record of group.records) {
      const key = aggregateKey(record);
      const previous = workspaceRows.get(key);
      if (previous && previous.signature === JSON.stringify(record)) {
        nextRows.set(key, previous);
        if (section.moveBefore && previous.row.isConnected && section.isConnected) section.moveBefore(previous.row, null);
        else section.append(previous.row);
        previous.row.querySelector("[data-workspace-record]").setAttribute("aria-pressed", String(key === displayedInspection));
        continue;
      }
      const button = aggregateElement("button", undefined, "workspace-record");
      button.type = "button";
      button.dataset.workspaceRecord = aggregateKey(record);
      button.setAttribute("aria-pressed", String(aggregateKey(record) === displayedInspection));
      button.append(aggregateElement("strong", aggregateRecordLabel(record)),
        aggregateElement("small", record.kind + " · " + record.item.status + (" · " + record.owner)));
      button.addEventListener("click", () => {
        workspaceInspected = aggregateKey(record);
        for (const row of result.querySelectorAll("[data-workspace-record]")) {
          row.setAttribute("aria-pressed", String(row === button));
        }
        renderAggregateInspector(record);
      });
      const row = aggregateElement("div", undefined, "workspace-aggregate-row");
      if (record.kind === "notes") {
        const checkbox = aggregateElement("input");
        checkbox.type = "checkbox";
        checkbox.dataset.workspaceSelect = aggregateKey(record);
        checkbox.setAttribute("aria-label", "Select " + aggregateRecordLabel(record) + " in " + record.owner);
        checkbox.checked = workspaceSelection.has(aggregateKey(record));
        checkbox.addEventListener("change", () => {
          setAggregateSelected(record, checkbox.checked);
          checkbox.checked = workspaceSelection.has(aggregateKey(record));
          renderAggregateSelection();
        });
        const label = aggregateElement("label", undefined, "workspace-record-choice");
        label.append(checkbox);
        row.append(label);
      }
      row.append(button);
      nextRows.set(key, { row, signature: JSON.stringify(record) });
      section.append(row);
    }
    if (result.moveBefore && section.isConnected) result.moveBefore(section, null);
    else result.append(section);
    sections.delete(group.owner);
  }
  for (const section of sections.values()) section.remove();
  for (const [key, previous] of workspaceRows) if (nextRows.get(key) !== previous) previous.row.remove();
  workspaceRows.clear();
  for (const [key, row] of nextRows) workspaceRows.set(key, row);
  result.querySelector(":scope > p")?.remove();
  if (active?.isConnected && result.contains(active) && document.activeElement !== active) active.focus({ preventScroll: true });
  if (!records.length) result.append(aggregateElement("p", "No matching records."));
  document.getElementById("workspace-record-count").textContent = String(records.length);
  renderAggregateInspector(inspected);
  renderAggregateSelection();
}

function renderAggregateInspector(record) {
  const inspector = document.getElementById("workspace-inspector");
  inspector.replaceChildren();
  if (!record) {
    inspector.append(aggregateElement("p", "Select a record."));
    return;
  }
  inspector.append(aggregateElement("h2", aggregateRecordLabel(record)),
    aggregateElement("p", record.item.status),
    aggregateElement("h3", "Owner"), aggregateElement("p", record.owner),
    aggregateElement("h3", "Record ID"), aggregateElement("p", record.item.id));
  if (record.item.createdAt) inspector.append(aggregateElement("p", "Created " + record.item.createdAt));
  if (record.kind === "handoffs") {
    for (const note of record.item.notes) inspector.append(aggregateElement("p", note.text));
  } else {
    const content = aggregateElement("div", undefined, "workspace-inspector-content");
    showMarkdown(content, record.item.html, record.item.text);
    inspector.append(content);
  }
  if (record.item.bugReport) {
    inspector.append(aggregateElement("h3", "Source project"),
      aggregateElement("p", record.item.bugReport.sourceScope));
    inspector.append(aggregateLinkButton("View source note", record.item.bugReport.sourceScope, record.item.bugReport.sourceNoteId));
    for (const field of ["expected", "actual", "steps"]) {
      inspector.append(aggregateElement("h3", field), aggregateElement("p", record.item.bugReport[field]));
    }
  }
  for (const link of record.item.reportedTo || []) {
    inspector.append(aggregateElement("p", "Reported to " + link.scope + " · " + link.status),
      aggregateLinkButton("View linked report", link.currentScope || link.scope, link.noteId));
  }
  const open = aggregateElement("button", "Open owner notebook", "primary");
  open.type = "button";
  open.id = "workspace-open-owner";
  open.addEventListener("click", () => {
    switchScope(record.owner, "all", record.kind === "reports" ? "inbox" : "notes");
    navigateWorkspace(record.kind === "reports" ? "inbox" : "notes");
  });
  inspector.append(open);
  if (record.kind === "notes") {
    const edit = aggregateElement("button", "Edit note", "status");
    edit.type = "button";
    edit.addEventListener("click", () => openWorkspaceNote(record));
    inspector.append(edit);
  }
  if (record.kind !== "handoffs") renderAggregateNoteActions(inspector, record);
}

function aggregateLinkButton(label, owner, id) {
  const button = aggregateElement("button", label, "status");
  button.type = "button";
  const project = workspaceProjects.find(item => item.scope === owner && [...item.notes, ...item.reports].some(note => note.id === id)) ||
    workspaceProjects.find(item => [...item.notes, ...item.reports].some(note => note.id === id));
  const kind = project?.notes.some(item => item.id === id) ? "notes" : "reports";
  const item = project?.[kind].find(item => item.id === id);
  button.disabled = !item;
  button.addEventListener("click", () => {
    workspaceInspected = aggregateKey({ owner: project.scope, kind, item });
    applyWorkspaceView({ scopes: [project.scope], query: "", kind: "all", status: "all", group: "project", sort: "oldest" });
    document.getElementById("workspace-inspector").querySelector("h2").setAttribute("tabindex", "-1");
    document.getElementById("workspace-inspector").querySelector("h2").focus();
  });
  return button;
}

function renderAggregateNoteActions(inspector, record) {
  const status = aggregateElement("p");
  status.setAttribute("role", "status");
  const fallback = aggregateElement("textarea");
  fallback.readOnly = true;
  fallback.hidden = true;
  fallback.setAttribute("aria-label", "Manual copy text");
  inspector.append(createCopyButton("id", record.item.id, status, fallback),
    createCopyButton("reference", `Human Review note: ${record.item.id}\nProject: ${record.owner}`, status, fallback));
  const done = record.item.status === "done";
  const change = aggregateElement("button", done ? "Reopen" : record.item.bugReport ? "Mark fix available" : "Done", "status");
  change.type = "button";
  change.addEventListener("click", async () => {
    change.disabled = true;
    try {
      await request("PATCH", aggregateNotePath(record), { status: done ? "pending" : "done" });
      await refreshAggregate();
      document.getElementById("workspace-read-status").textContent = "Status saved in " + record.owner;
    } catch (error) { status.textContent = error.message; change.disabled = false; }
  });
  inspector.append(change);
  if (record.kind === "notes") {
    const remove = aggregateElement("button", "Delete note", "status delete");
    remove.type = "button";
    remove.addEventListener("click", () => openWorkspaceDelete(record));
    inspector.append(remove);
  }
  if (record.kind === "reports") {
    const promote = aggregateElement("button", "Move to Notes", "status");
    promote.type = "button";
    promote.addEventListener("click", async () => {
      promote.disabled = true;
      try {
        const result = await request("POST", "/api/notepad/reports/" + encodeURIComponent(record.item.id) + "/promote?scope=" + encodeURIComponent(record.owner), {});
        workspaceInspected = aggregateKey({ owner: record.owner, kind: "notes", item: result.note });
        await refreshAggregate();
      } catch (error) { status.textContent = error.message; promote.disabled = false; }
    });
    inspector.append(promote);
  } else if (!record.item.bugReport) {
    const report = aggregateElement("button", "Report issue", "status");
    report.type = "button";
    report.addEventListener("click", () => openWorkspaceReport(record));
    inspector.append(report);
  }
  inspector.append(status, fallback);
}

function aggregateNotePath(record) {
  return "/api/notepad/" + encodeURIComponent(record.item.id) + "?scope=" + encodeURIComponent(record.owner);
}

async function refreshAggregate() {
  if (workspaceLoading) return;
  workspaceLoading = true;
  const status = document.getElementById("workspace-read-status");
  const refresh = document.getElementById("workspace-refresh");
  refresh.disabled = true;
  status.textContent = "Loading workspace…";
  renderAggregateSelection();
  renderAggregateScopes();
  try {
    const result = await request("GET", "/api/notepad/workspace");
    workspaceProjects = result.projects;
    if (result.workspaceState) {
      workspaceSavedViews = result.workspaceState.views;
      renderWorkspaceViews();
      for (const draft of result.workspaceState.drafts) {
        const key = "human-review-notepad.draft." + JSON.stringify([draft.owner, draft.id]);
        if (!workspaceNoteDrafts.has(key)) workspaceNoteDrafts.set(key, { text: draft.text, base: draft.base });
      }
    }
    for (const [key, operationId] of workspaceSendOperations) {
      const [owner] = JSON.parse(key);
      const project = workspaceProjects.find(item => item.scope === owner);
      if (project?.handoffs.some(item => item.operationId === operationId)) {
        workspaceSelection.delete(key);
        workspaceUncertain.delete(key);
        workspaceSendOperations.delete(key);
      }
    }
    if (workspaceSelectedScopes) {
      const available = new Set(workspaceProjects.map(project => project.scope));
      workspaceSelectedScopes = new Set([...workspaceSelectedScopes].filter(owner => available.has(owner)));
    }
    workspaceLoaded = true;
    workspaceReadFailed = false;
    renderAggregateScopes();
    renderAggregateRecords();
    status.textContent = "Workspace loaded";
  } catch (error) {
    workspaceReadFailed = true;
    status.textContent = "Could not load workspace. Refresh to retry: " + error.message;
  } finally {
    workspaceLoading = false;
    refresh.disabled = false;
    renderAggregateSelection();
    renderAggregateScopes();
  }
}

document.getElementById("workspace-refresh").addEventListener("click", refreshAggregate);
for (const id of ["workspace-query", "workspace-kind", "workspace-status", "workspace-group", "workspace-sort"]) {
  document.getElementById(id).addEventListener("input", renderAggregateRecords);
}

function renderWorkspaceViews() {
  const select = document.getElementById("workspace-saved-views");
  const selected = select.value;
  select.replaceChildren(new Option("Choose view", ""), ...workspaceSavedViews.map(view => new Option(view.name, view.name)));
  select.value = selected;
}

function applyWorkspaceView(view) {
  workspaceSelectedScopes = view.scopes === null ? null : new Set(view.scopes);
  for (const key of ["query", "kind", "status", "group", "sort"]) document.getElementById("workspace-" + key).value = view[key];
  renderAggregateScopes();
  renderAggregateRecords();
}

document.getElementById("workspace-reset").addEventListener("click", () =>
  applyWorkspaceView({ scopes: null, query: "", kind: "all", status: "all", group: "project", sort: "oldest" }));
document.getElementById("workspace-restore-view").addEventListener("click", () => {
  const view = workspaceSavedViews.find(item => item.name === document.getElementById("workspace-saved-views").value);
  if (view) applyWorkspaceView(view);
});
document.getElementById("workspace-save-view").addEventListener("submit", async event => {
  event.preventDefault();
  const name = document.getElementById("workspace-view-name").value.trim();
  if (!name) return;
  const view = { scopes: workspaceSelectedScopes === null ? null : [...workspaceSelectedScopes] };
  for (const key of ["query", "kind", "status", "group", "sort"]) view[key] = document.getElementById("workspace-" + key).value;
  const status = document.getElementById("workspace-read-status");
  try {
    const state = await request("POST", "/api/notepad/workspace/view", { name, view });
    workspaceSavedViews = state.views;
    renderWorkspaceViews();
    document.getElementById("workspace-saved-views").value = name;
    status.textContent = "Saved view: " + name;
  } catch (error) { status.textContent = error.message; }
});

function setAggregateSelected(record, checked) {
  const key = aggregateKey(record);
  if (checked && !workspaceSelection.has(key) && workspaceSelection.size >= 100) return;
  workspaceLastRemoved = null;
  if (checked) workspaceSelection.set(key, record);
  else workspaceSelection.delete(key);
}

function aggregateOwnerGroups() {
  const groups = new Map();
  for (const record of workspaceSelection.values()) {
    if (!groups.has(record.owner)) groups.set(record.owner, []);
    groups.get(record.owner).push(record);
  }
  return groups;
}

function renderAggregateOwner(owner, records, visible) {
  const details = aggregateElement("details");
  details.dataset.workspaceOwner = owner;
  details.open = workspaceOpenOwners.has(owner);
  details.addEventListener("toggle", () => {
    if (details.open) workspaceOpenOwners.add(owner);
    else workspaceOpenOwners.delete(owner);
  });
  const hidden = records.filter(record => !visible.has(aggregateKey(record))).length;
  details.append(aggregateElement("summary", aggregateScopeLabel(owner) + " · " + records.length +
    (hidden ? " (" + hidden + " hidden)" : "")));
  const list = aggregateElement("ul");
  for (const record of records) {
    const row = aggregateElement("li");
    const key = aggregateKey(record);
    const remove = aggregateElement("button", "Remove", "status");
    remove.type = "button";
    remove.disabled = workspaceBusy;
    remove.setAttribute("aria-label", "Remove " + aggregateRecordLabel(record) + " from selection");
    remove.addEventListener("click", () => {
      workspaceLastRemoved = record;
      workspaceSelection.delete(key);
      renderAggregateSelection();
      document.getElementById("workspace-undo-selection").focus();
    });
    row.append(aggregateElement("span", aggregateRecordLabel(record) +
      (visible.has(key) ? "" : " · Hidden")), remove);
    list.append(row);
  }
  details.append(list);
  return details;
}

function renderPendingSends() {
  const container = document.getElementById("workspace-pending-sends");
  container.replaceChildren();
  for (const project of workspaceProjects) for (const intent of project.pendingSends || []) {
    const row = aggregateElement("div");
    const label = aggregateElement("span", "Prepared delivery · " + project.scope + " · " + intent.notes.length + " notes");
    const retry = aggregateElement("button", "Review and resume", "status");
    retry.type = "button";
    retry.disabled = workspaceBusy || workspaceLoading || workspaceReadFailed;
    retry.addEventListener("click", () => {
      if (!window.confirm("Send the saved snapshot of " + intent.notes.length + " notes to " + project.scope + "?")) return;
      void resumePreparedSend(project.scope, intent);
    });
    const details = aggregateElement("details");
    details.append(aggregateElement("summary", "Saved snapshot"));
    for (const note of intent.notes) details.append(aggregateElement("p", note.text));
    const cancel = aggregateElement("button", "Cancel prepared delivery", "status");
    cancel.type = "button";
    cancel.disabled = retry.disabled;
    cancel.addEventListener("click", async () => {
      if (!window.confirm("Cancel only this prepared delivery? The original notes remain unchanged.")) return;
      retry.disabled = cancel.disabled = true;
      try {
        await request("POST", "/api/notepad/send/cancel?scope=" + encodeURIComponent(project.scope), { operationId: intent.operationId });
        for (const note of intent.notes) {
          const key = aggregateKey({ owner: project.scope, kind: "notes", item: note });
          workspaceUncertain.delete(key);
          workspaceSendOperations.delete(key);
        }
        await refreshAggregate();
      } catch (error) { document.getElementById("workspace-read-status").textContent = error.message; }
      finally { retry.disabled = cancel.disabled = false; }
    });
    row.append(label, retry, cancel, details);
    container.append(row);
  }
}

async function resumePreparedSend(owner, intent) {
  if (workspaceBusy) return;
  workspaceBusy = true;
  renderAggregateSelection();
  const status = document.getElementById("workspace-read-status");
  try {
    await request("POST", "/api/notepad/send?scope=" + encodeURIComponent(owner),
      { noteIds: intent.notes.map(note => note.id), operationId: intent.operationId });
    for (const note of intent.notes) {
      const key = aggregateKey({ owner, kind: "notes", item: note });
      workspaceSelection.delete(key);
      workspaceUncertain.delete(key);
    }
    await refreshAggregate();
    status.textContent = "Prepared delivery completed. Check receipts for " + owner;
  } catch (error) {
    await refreshAggregate();
    status.textContent = "Delivery outcome requires verification: " + error.message;
  } finally {
    workspaceBusy = false;
    renderAggregateSelection();
  }
}

function renderAggregateSelection() {
  const visibleNotes = workspaceVisible.filter(record => record.kind === "notes");
  const visible = new Set(visibleNotes.map(aggregateKey));
  const hidden = [...workspaceSelection.keys()].filter(key => !visible.has(key)).length;
  const count = workspaceSelection.size;
  const summary = document.getElementById("workspace-selection-summary");
  summary.textContent = count + " selected" + (hidden ? " · " + hidden + " hidden" : "") + (count === 100 ? " · maximum 100" : "");
  const known = new Set(workspaceProjects.flatMap(project => project.notes.map(item =>
    aggregateKey({ owner: project.scope, kind: "notes", item }))));
  const stale = [...workspaceSelection.keys()].some(key => !known.has(key));
  const pendingKeys = new Set(workspaceProjects.flatMap(project => (project.pendingSends || []).flatMap(intent =>
    intent.notes.map(item => aggregateKey({ owner: project.scope, kind: "notes", item })))));
  const uncertain = [...workspaceSelection.keys()].some(key => workspaceUncertain.has(key) || pendingKeys.has(key));
  if (stale) summary.textContent += " · unavailable records";
  if (uncertain) summary.textContent += " · delivery uncertain; verify receipts";
  const blocked = !count || workspaceBusy || workspaceLoading || workspaceReadFailed || stale || uncertain;
  document.getElementById("workspace-send").disabled = blocked;
  const groups = aggregateOwnerGroups();
  document.getElementById("workspace-move").disabled = blocked ||
    !workspaceProjects.some(project => !groups.has(project.scope));
  const wholeOwner = workspaceWholeOwner();
  document.getElementById("workspace-move-all").disabled = workspaceBusy || workspaceLoading || workspaceReadFailed ||
    !wholeOwner?.notes.length || workspaceProjects.length < 2 ||
    wholeOwner.notes.some(item => pendingKeys.has(aggregateKey({ owner: wholeOwner.scope, kind: "notes", item })));
  document.getElementById("workspace-clear-selection").disabled = !count || workspaceBusy;
  const undo = document.getElementById("workspace-undo-selection");
  undo.hidden = !workspaceLastRemoved;
  undo.disabled = count >= 100 || workspaceBusy;
  const all = document.getElementById("workspace-select-filtered");
  const visibleSelected = visibleNotes.filter(record => workspaceSelection.has(aggregateKey(record))).length;
  all.checked = !!visibleNotes.length && visibleSelected === visibleNotes.length;
  all.indeterminate = visibleSelected > 0 && !all.checked;
  all.disabled = !visibleNotes.length || workspaceBusy;
  for (const checkbox of document.querySelectorAll("[data-workspace-select]")) {
    checkbox.checked = workspaceSelection.has(checkbox.dataset.workspaceSelect);
    checkbox.disabled = workspaceBusy;
  }
  const ledger = document.getElementById("workspace-owner-ledger");
  for (const details of ledger.querySelectorAll("details[open]")) workspaceOpenOwners.add(details.dataset.workspaceOwner);
  ledger.replaceChildren(...[...groups].map(([owner, records]) => renderAggregateOwner(owner, records, visible)));
  renderPendingSends();
}

function workspaceWholeOwner() {
  const owners = workspaceProjects.filter(project => workspaceSelectedScopes === null || workspaceSelectedScopes.has(project.scope));
  return owners.length === 1 ? owners[0] : null;
}

function openAggregateBatch(mode) {
  const button = document.getElementById("workspace-" + mode);
  if (button.disabled) return;
  const whole = mode === "move-all" ? workspaceWholeOwner() : null;
  if (mode === "move-all" && !whole) return;
  const groups = whole ? new Map([[whole.scope, whole.notes.map(item => ({ owner: whole.scope, kind: "notes", item }))]]) : aggregateOwnerGroups();
  const records = [...groups.values()].flat();
  const visible = new Set(workspaceVisible.map(aggregateKey));
  const hidden = records.filter(record => !visible.has(aggregateKey(record))).length;
  workspaceBatch = { mode, groups };
  const destination = document.getElementById("workspace-batch-destination");
  destination.replaceChildren(new Option("Choose project", ""), ...workspaceProjects
    .filter(project => !groups.has(project.scope)).map(project => new Option(aggregateScopeLabel(project.scope), project.scope)));
  destination.required = mode !== "send";
  destination.disabled = mode === "send";
  document.getElementById("workspace-batch-destination-label").hidden = mode === "send";
  document.getElementById("workspace-batch-title").textContent = mode === "send" ? "Send to agent" : whole ? "Move entire notebook" : "Move notes";
  document.getElementById("workspace-batch-summary").textContent =
    records.length + " records across " + groups.size + " projects · " + hidden + " hidden. " +
    (mode === "send" ? "One snapshot per owner. Original notes remain unchanged." : "Move to the selected destination.");
  document.getElementById("workspace-batch-owners").replaceChildren(...[...groups].map(([owner, records]) =>
    aggregateElement("li", owner + " · " + records.length)));
  document.getElementById("workspace-batch-message").textContent = "";
  document.getElementById("workspace-batch-confirm").textContent = mode === "send" ? "Send snapshots" : "Move here";
  document.getElementById("workspace-batch-dialog").showModal();
}

async function applyAggregateBatch(event) {
  event.preventDefault();
  if (workspaceBusy || !workspaceBatch) return;
  const { mode, groups } = workspaceBatch;
  const destination = document.getElementById("workspace-batch-destination").value;
  if (mode !== "send" && (!destination || groups.has(destination))) return;
  workspaceBusy = true;
  const confirm = document.getElementById("workspace-batch-confirm");
  const cancel = document.getElementById("workspace-batch-cancel");
  confirm.disabled = cancel.disabled = true;
  renderAggregateSelection();
  const failures = [];
  let completed = 0;
  for (const [owner, records] of groups) {
    try {
      const noteIds = records.map(record => record.item.id);
      if (mode === "send") {
        const operationId = crypto.randomUUID();
        const payload = { noteIds, operationId };
        for (const record of records) workspaceSendOperations.set(aggregateKey(record), operationId);
        await request("POST", "/api/notepad/send/prepare?scope=" + encodeURIComponent(owner), payload);
        await request("POST", "/api/notepad/send?scope=" + encodeURIComponent(owner), payload);
      } else {
        await request("POST", "/api/notepad/move?scope=" + encodeURIComponent(owner),
          mode === "move-all" ? { destination, all: true, expectedNoteIds: noteIds } : { destination, noteIds });
      }
      for (const record of records) {
        const key = aggregateKey(record);
        workspaceSelection.delete(key);
        workspaceSendOperations.delete(key);
      }
      completed++;
    } catch (error) {
      const uncertain = !(error.status >= 400 && error.status < 500);
      if (uncertain) for (const record of records) workspaceUncertain.add(aggregateKey(record));
      failures.push(owner + ": " + error.message + (uncertain ? " (verify outcome before retrying)" : ""));
    }
  }
  workspaceLastRemoved = null;
  workspaceBatch = null;
  workspaceBusy = false;
  confirm.disabled = cancel.disabled = false;
  document.getElementById("workspace-batch-dialog").close();
  await refreshAggregate();
  document.getElementById("workspace-read-status").textContent = completed + " owner batches completed." +
    (failures.length ? " Failed: " + failures.join("; ") : "") +
    (workspaceReadFailed ? " Refresh failed; records may be stale. Refresh to retry." : "");
  renderAggregateSelection();
  document.getElementById("workspace-selection-summary").setAttribute("tabindex", "-1");
  document.getElementById("workspace-selection-summary").focus();
}

document.getElementById("workspace-select-filtered").addEventListener("change", event => {
  for (const record of workspaceVisible.filter(item => item.kind === "notes")) {
    setAggregateSelected(record, event.target.checked);
  }
  renderAggregateSelection();
});
document.getElementById("workspace-clear-selection").addEventListener("click", () => {
  workspaceSelection.clear();
  workspaceLastRemoved = null;
  renderAggregateSelection();
});
document.getElementById("workspace-undo-selection").addEventListener("click", () => {
  if (!workspaceLastRemoved || workspaceSelection.size >= 100) return;
  workspaceSelection.set(aggregateKey(workspaceLastRemoved), workspaceLastRemoved);
  workspaceLastRemoved = null;
  renderAggregateSelection();
  document.getElementById("workspace-selection-summary").setAttribute("tabindex", "-1");
  document.getElementById("workspace-selection-summary").focus();
});
for (const mode of ["move", "move-all", "send"]) {
  document.getElementById("workspace-" + mode).addEventListener("click", () => openAggregateBatch(mode));
}
document.getElementById("workspace-batch-form").addEventListener("submit", applyAggregateBatch);
document.getElementById("workspace-batch-cancel").addEventListener("click", () => {
  workspaceBatch = null;
  document.getElementById("workspace-batch-dialog").close();
});
document.getElementById("workspace-batch-dialog").addEventListener("cancel", event => {
  if (workspaceBusy) event.preventDefault();
  else workspaceBatch = null;
});

// Capture and edit share owner-keyed drafts, independent of aggregate filters.
const workspaceNoteDialog = document.getElementById("workspace-note-dialog");
const workspaceNoteForm = document.getElementById("workspace-note-form");
const workspaceNoteOwner = document.getElementById("workspace-note-owner");
const workspaceNoteText = document.getElementById("workspace-note-text");
const workspaceNoteMessage = document.getElementById("workspace-note-message");
const workspaceNoteSave = document.getElementById("workspace-note-save");
const workspaceNoteClose = document.getElementById("workspace-note-close");
const workspaceNoteDiscard = document.getElementById("workspace-note-discard");
const workspaceNoteDrafts = new Map();
let workspaceEditing = null;
let workspaceNoteSaving = false;
let workspaceDraftBase = null;
let workspaceDraftWrites = Promise.resolve();

function workspaceDraftKey() {
  return "human-review-notepad.draft." + JSON.stringify([workspaceNoteOwner.value, workspaceEditing?.item.id || null]);
}

function persistWorkspaceDraft(value) {
  if (!workspaceNoteOwner.value) return;
  const key = workspaceDraftKey();
  const draft = value === null ? null : { text: value, base: workspaceDraftBase };
  workspaceNoteDrafts.set(key, draft);
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(draft));
  } catch {
    workspaceNoteMessage.textContent = "Browser storage unavailable. Saving to the local server.";
  }
  const owner = workspaceNoteOwner.value;
  const id = workspaceEditing?.item.id || null;
  workspaceDraftWrites = workspaceDraftWrites.then(() =>
    request("POST", "/api/notepad/workspace/draft?scope=" + encodeURIComponent(owner), { id, draft })
  ).catch(() => {
    workspaceNoteMessage.textContent = "Server draft save failed. Keep this browser open or copy the draft.";
  });
}

function restoreWorkspaceDraft() {
  const key = workspaceDraftKey();
  let draft = workspaceNoteDrafts.get(key);
  if (draft === undefined) {
    try {
      const saved = localStorage.getItem(key);
      if (saved !== null) {
        try { draft = JSON.parse(saved); }
        catch { draft = { text: saved, base: null }; }
        if (typeof draft !== "object" || draft === null) draft = { text: saved, base: null };
      }
    }
    catch { workspaceNoteMessage.textContent = "Browser storage unavailable. Drafts cannot survive reload."; }
  }
  workspaceNoteText.disabled = !workspaceNoteOwner.value;
  workspaceDraftBase = draft ? draft.base : workspaceEditing?.item.updatedAt ?? null;
  workspaceNoteText.value = workspaceNoteOwner.value ? draft?.text ?? workspaceEditing?.item.text ?? "" : "";
  if (workspaceEditing && workspaceDraftBase !== workspaceEditing.item.updatedAt) {
    workspaceNoteMessage.textContent = "This draft predates the current note. Copy your draft before discarding it and reviewing the current version.";
  }
  workspaceNoteText.setCustomValidity("");
}

function openWorkspaceNote(record = null) {
  workspaceEditing = record;
  workspaceNoteMessage.textContent = "";
  document.getElementById("workspace-note-title").textContent = record ? "Edit note" : "Capture note";
  renderScopeOptions(workspaceNoteOwner, workspaceProjects.map(project => project.scope), true);
  workspaceNoteOwner.value = record?.owner || "";
  workspaceNoteOwner.disabled = !!record;
  restoreWorkspaceDraft();
  workspaceNoteDialog.showModal();
  (record ? workspaceNoteText : workspaceNoteOwner).focus();
}

async function saveWorkspaceNote(event) {
  event.preventDefault();
  if (workspaceNoteSaving) return;
  const owner = workspaceNoteOwner.value;
  const text = workspaceNoteText.value;
  if (!workspaceProjects.some(project => project.scope === owner)) {
    workspaceNoteMessage.textContent = "Choose an existing project.";
    workspaceNoteOwner.focus();
    return;
  }
  if (!text.trim() || text.length > 4000) {
    workspaceNoteText.setCustomValidity("Enter a non-empty note of up to 4000 characters.");
    workspaceNoteText.reportValidity();
    return;
  }
  const record = workspaceEditing;
  if (record && workspaceDraftBase !== record.item.updatedAt) {
    workspaceNoteMessage.textContent = "Stale draft retained. Copy it, discard the draft, and review the current version before editing.";
    return;
  }
  const path = "/api/notepad" + (record ? "/" + encodeURIComponent(record.item.id) : "") + "?scope=" + encodeURIComponent(owner);
  workspaceNoteSaving = true;
  workspaceNoteSave.disabled = workspaceNoteClose.disabled = workspaceNoteDiscard.disabled = true;
  workspaceNoteOwner.disabled = workspaceNoteText.disabled = true;
  try {
    await workspaceDraftWrites;
    const result = await request(record ? "PATCH" : "POST", path, record ? { text, expectedUpdatedAt: workspaceDraftBase } : { text, author: "user", existingScope: true });
    persistWorkspaceDraft(null);
    await workspaceDraftWrites;
    workspaceInspected = aggregateKey({ owner, kind: "notes", item: result.note });
    workspaceNoteDialog.close();
    await refreshAggregate();
    document.getElementById("workspace-read-status").textContent = workspaceReadFailed
      ? "Note saved. Refresh failed; reload the workspace to see it."
      : "Note saved in " + owner;
  } catch (error) {
    workspaceNoteMessage.textContent = error.message + " Draft retained.";
    if (error.status === 409) await refreshAggregate();
  } finally {
    workspaceNoteSaving = false;
    workspaceNoteSave.disabled = workspaceNoteClose.disabled = workspaceNoteDiscard.disabled = false;
    workspaceNoteOwner.disabled = !!record;
    workspaceNoteText.disabled = false;
  }
}

document.getElementById("workspace-capture").addEventListener("click", () => openWorkspaceNote());
workspaceNoteOwner.addEventListener("change", restoreWorkspaceDraft);
workspaceNoteText.addEventListener("input", () => {
  workspaceNoteText.setCustomValidity("");
  persistWorkspaceDraft(workspaceNoteText.value);
});
workspaceNoteForm.addEventListener("submit", saveWorkspaceNote);
workspaceNoteClose.addEventListener("click", () => workspaceNoteDialog.close());
workspaceNoteDiscard.addEventListener("click", () => {
  if (!workspaceNoteOwner.value || !window.confirm("Discard this unsaved draft?")) return;
  persistWorkspaceDraft(null);
  restoreWorkspaceDraft();
});
workspaceNoteDialog.addEventListener("cancel", event => {
  if (workspaceNoteSaving) event.preventDefault();
});


const workspaceDeleteDialog = document.getElementById("workspace-delete-dialog");
const workspaceDeleteConfirm = document.getElementById("workspace-delete-confirm");
const workspaceDeleteCancel = document.getElementById("workspace-delete-cancel");
let workspaceDeleting = null;

function openWorkspaceDelete(record) {
  workspaceDeleting = record;
  document.getElementById("workspace-delete-summary").textContent = record.owner + " · " + record.item.id + " · " + aggregateRecordLabel(record);
  document.getElementById("workspace-delete-message").textContent = "";
  workspaceDeleteDialog.showModal();
}
workspaceDeleteCancel.addEventListener("click", () => workspaceDeleteDialog.close());
workspaceDeleteDialog.addEventListener("cancel", event => {
  if (workspaceDeleteConfirm.disabled) event.preventDefault();
});
document.getElementById("workspace-delete-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!workspaceDeleting || workspaceDeleteConfirm.disabled) return;
  const record = workspaceDeleting;
  workspaceDeleteConfirm.disabled = workspaceDeleteCancel.disabled = true;
  try {
    await request("DELETE", aggregateNotePath(record));
    workspaceSelection.delete(aggregateKey(record));
    workspaceDeleteDialog.close();
    await refreshAggregate();
    document.getElementById("workspace-read-status").textContent = "Note deleted in " + record.owner;
  } catch (error) {
    document.getElementById("workspace-delete-message").textContent = error.message;
  } finally {
    workspaceDeleteConfirm.disabled = workspaceDeleteCancel.disabled = false;
  }
});

const workspaceReportDialog = document.getElementById("workspace-report-dialog");
const workspaceReportForm = document.getElementById("workspace-report-form");
let workspaceReportSource = null;

function openWorkspaceReport(record) {
  workspaceReportSource = record;
  workspaceReportForm.reset();
  document.getElementById("workspace-report-source").textContent = record.owner + " · " + aggregateRecordLabel(record);
  document.getElementById("workspace-report-message").textContent = "";
  document.getElementById("workspace-report-projects").replaceChildren(...workspaceProjects
    .filter(project => project.scope !== record.owner).map(project => new Option(project.scope, project.scope)));
  workspaceReportDialog.showModal();
}

document.getElementById("workspace-report-cancel").addEventListener("click", () => workspaceReportDialog.close());
workspaceReportDialog.addEventListener("cancel", event => {
  if (document.getElementById("workspace-report-save").disabled) event.preventDefault();
});
workspaceReportForm.addEventListener("submit", async event => {
  event.preventDefault();
  const source = workspaceReportSource;
  const submit = document.getElementById("workspace-report-save");
  const cancel = document.getElementById("workspace-report-cancel");
  if (!source || submit.disabled) return;
  const payload = { noteId: source.item.id };
  for (const key of ["destination", "expected", "actual", "steps"]) payload[key] = document.getElementById("workspace-report-" + key).value.trim();
  submit.disabled = cancel.disabled = true;
  try {
    await request("POST", "/api/notepad/report?scope=" + encodeURIComponent(source.owner), payload);
    workspaceReportDialog.close();
    await refreshAggregate();
    document.getElementById("workspace-read-status").textContent = "Report created or existing report returned.";
  } catch (error) {
    document.getElementById("workspace-report-message").textContent = error.message;
  } finally {
    submit.disabled = cancel.disabled = false;
  }
});

function reviewLink(path, label) {
  const link = aggregateElement("a", label, "status");
  link.href = path;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

async function refreshReviews() {
  if (reviewsLoading) return;
  reviewsLoading = true;
  const status = document.getElementById("review-status");
  status.textContent = "Loading reviews…";
  try {
    const [result, available] = await Promise.all([
      request("GET", "/api/notepad/reviews"), request("GET", "/api/notepad/scopes"),
    ]);
    renderScopeOptions(document.getElementById("review-owner"), available.scopes, true);
    const list = document.getElementById("review-list");
    list.replaceChildren(...result.reviews.map(review => {
      const row = aggregateElement("li");
      row.append(aggregateElement("strong", review.target),
        aggregateElement("small", (review.owner || "Unassigned") + " · " + review.mode + " · " + review.status +
          (review.submissionRevision ? " · revision " + review.submissionRevision : "")));
      if (review.activePath) row.append(reviewLink(review.activePath, "Open native editor"));
      else {
        const open = aggregateElement("button", "Prepare native editor", "status");
        open.type = "button";
        open.addEventListener("click", () => void prepareNativeReview(review.target, review.owner));
        row.append(open);
      }
      return row;
    }));
    status.textContent = result.reviews.length + " registered reviews";
  } catch (error) { status.textContent = "Could not load reviews: " + error.message; }
  finally { reviewsLoading = false; }
}

async function prepareNativeReview(target, owner) {
  const status = document.getElementById("review-status");
  try {
    const result = await request("POST", "/api/session", { target, ...(owner ? { reviewOwner: owner } : {}) });
    const link = reviewLink(result.path, "Open native editor");
    document.getElementById("review-launch").replaceChildren(link);
    await refreshReviews();
    link.focus();
  } catch (error) { status.textContent = error.message; }
}
document.getElementById("reviews-refresh").addEventListener("click", refreshReviews);
document.getElementById("review-open-form").addEventListener("submit", event => {
  event.preventDefault();
  void prepareNativeReview(document.getElementById("review-target").value.trim(), document.getElementById("review-owner").value);
});
if (route === "reviews") void refreshReviews();

projectScopeTrigger.addEventListener("pointerdown", () => { projectScopeTrigger.dataset.input = "pointer"; });
projectScopeTrigger.addEventListener("keydown", () => { projectScopeTrigger.dataset.input = "keyboard"; });
projectScopeTrigger.addEventListener("click", event => projectScopeOpen ? closeWorkspaceScope(true) : openWorkspaceScope(event.detail > 0));
projectScopePanel.addEventListener("pointerdown", () => {
  cancelScopeMotion();
  projectScopePanel.dataset.input = "pointer";
});
projectScopePanel.addEventListener("keydown", () => {
  cancelScopeMotion();
  projectScopePanel.dataset.input = "keyboard";
});
projectScopeReducedMotion.addEventListener?.("change", event => {
  if (event.matches) cancelScopeMotion();
});
document.addEventListener("pointerdown", event => {
  if (projectScopeOpen && !projectScopePanel.contains(event.target) && !projectScopeTrigger.contains(event.target)) {
    const focusable = event.target.closest("button,input,select,textarea,a[href],[tabindex]");
    closeWorkspaceScope(!focusable);
  }
}, true);
document.addEventListener("focusin", event => {
  if (projectScopeOpen && !projectScopePanel.contains(event.target) && !projectScopeTrigger.contains(event.target)) closeWorkspaceScope(false);
});
document.addEventListener("keydown", event => {
  if (!projectScopeOpen || event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    closeWorkspaceScope(true);
  } else if (event.key === "ArrowDown" && event.target.id === "workspace-scope-search") {
    const first = projectScopePanel.querySelector("#workspace-scopes button:not(:disabled),#workspace-scopes input:not(:disabled)");
    if (first) { event.preventDefault(); first.focus(); }
  }
}, true);
window.addEventListener("resize", projectScopePosition);
