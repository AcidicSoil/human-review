const showDialog = dialog => window.hrDialogs?.open(dialog) ?? dialog.showModal();
const closeDialog = dialog => window.hrDialogs?.close(dialog) ?? dialog.close();
let scope = new URL(location.href).searchParams.get("scope") || "";
const token = document.body.dataset.token;
const decisionToken = document.body.dataset.decisionToken;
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
let workspaceProjects = [];
let workspaceSelectedScopes = null;
let workspaceInspected = null;
let workspaceInspectorOpen = true;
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
const recordGroupExpansion = new Map();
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
const projectsToggle = document.getElementById("projects-toggle");
let projectsCollapsed = true;
workspace.classList.add("sidebar-collapsed");
const workspaceLinks = [...document.querySelectorAll("[data-route]")];
const settingsLinks = [...document.querySelectorAll("[data-settings-view]")];
const settingsInputs = [...document.querySelectorAll("[data-pref]")];
const SETTINGS_KEY = "human-review-notepad.ui";
const preferences = {
  showDate: true, showTags: true, startCollapsed: true, showSource: true, showStatus: true, theme: "light",
  ...readPreferences(),
};
const initialRoute = new URL(location.href).searchParams.get("route") || "notes";
let route = initialRoute === "owner-inbox" ? "notes" : initialRoute;
if (initialRoute === "owner-inbox") view = "inbox";
let settingsSection = "appearance";
const routeKinds = { workspace: "all", notepad: "notes", "needs-you": "all", tasks: "notes", inbox: "reports", reports: "reports", handoffs: "handoffs" };
const routeTitles = { workspace: "Activity", notepad: "Notepad", "needs-you": "Needs you", tasks: "Notepad", inbox: "Issue Inbox", reports: "Issue Inbox", handoffs: "Handoffs" };
let activityKind = "all";
function isAggregateRoute(value) { return Object.hasOwn(routeKinds, value); }
function routeDefaults(value) {
  return { kind: routeKinds[value] || "all", query: "", status: "all",
    group: value === "notepad" ? "group" : value === "workspace" ? "project" : "status", sort: value === "workspace" ? "oldest" : "newest" };
}
workspaceInspectorOpen = !preferences.startCollapsed;
if (isAggregateRoute(initialRoute) && initialRoute !== "workspace") {
  for (const [key, value] of Object.entries(routeDefaults(initialRoute))) document.getElementById("workspace-" + key).value = value;
}

function readPreferences() {
  try { return JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}"); }
  catch { return {}; }
}

// Keep the approved default dimensions until a user explicitly resizes.
const paneSizes = { sidebar: "--sidebar-width", record: "--record-list-width", stacked: "--record-list-height" };
function restorePaneSizes() {
  for (const [key, property] of Object.entries(paneSizes)) {
    const value = preferences.paneSizes?.[key];
    if (Number.isFinite(value) && value > 0) workspace.style.setProperty(property, value + "px");
  }
}
function paneGeometry(handle) {
  const kind = handle.dataset.resize;
  const sidebar = kind === "sidebar";
  const owner = kind === "owner";
  const primary = owner ? document.getElementById("notes") : handle.parentElement;
  const parent = sidebar ? workspace : owner ? handle.parentElement : primary.parentElement;
  const vertical = !sidebar && !owner && getComputedStyle(parent).flexDirection === "column";
  const style = getComputedStyle(parent);
  const available = vertical ? parent.clientHeight :
    parent.clientWidth - (sidebar ? (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) : 0);
  const min = Math.min(sidebar ? 144 : vertical ? 180 : 280, available / 2);
  const max = Math.max(min, sidebar ? Math.min(420, available - 320) : Math.max(available / 2, available - (vertical ? 180 : 280)));
  return { key: sidebar ? "sidebar" : vertical ? "stacked" : "record", vertical, min, max,
    current: vertical ? primary.getBoundingClientRect().height : primary.getBoundingClientRect().width, primary, parent };
}
function updatePaneAria(handle) {
  if (!handle.getClientRects().length) return;
  const { vertical, min, max, current } = paneGeometry(handle);
  handle.setAttribute("aria-orientation", vertical ? "horizontal" : "vertical");
  handle.setAttribute("aria-valuemin", String(Math.round(min)));
  handle.setAttribute("aria-valuemax", String(Math.round(max)));
  handle.setAttribute("aria-valuenow", String(Math.round(current)));
  handle.setAttribute("aria-valuetext", Math.round(current) + " pixels");
}
function resizePane(handle, value) {
  const { key, min, max } = paneGeometry(handle);
  const size = Math.round(Math.max(min, Math.min(max, value)));
  workspace.style.setProperty(paneSizes[key], size + "px");
  preferences.paneSizes = { ...preferences.paneSizes, [key]: size };
  updatePaneAria(handle);
}
function savePaneSizes() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences)); } catch {}
}
function bindPaneResize(handle) {
  let drag = null;
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    const { vertical, current } = paneGeometry(handle);
    drag = { id: event.pointerId, current, vertical, start: vertical ? event.clientY : event.clientX };
    handle.setPointerCapture(event.pointerId);
    handle.setAttribute("data-dragging", "");
    handle.focus({ preventScroll: true });
    event.preventDefault();
  });
  handle.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    resizePane(handle, drag.current + (drag.vertical ? event.clientY : event.clientX) - drag.start);
  });
  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    handle.removeAttribute("data-dragging");
    savePaneSizes();
  }
  for (const event of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(event, finish);
  handle.addEventListener("keydown", event => {
    const { vertical, current, min, max } = paneGeometry(handle);
    const direction = vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    const step = event.shiftKey ? 64 : 16;
    const next = event.key === "Home" ? min : event.key === "End" ? max :
      event.key === direction[0] ? current - step : event.key === direction[1] ? current + step : null;
    if (next === null) return;
    event.preventDefault();
    resizePane(handle, next);
    savePaneSizes();
  });
  if (typeof ResizeObserver !== "undefined") {
    const { primary, parent } = paneGeometry(handle);
    const observer = new ResizeObserver(() => updatePaneAria(handle));
    observer.observe(primary);
    observer.observe(parent);
    observer.observe(handle);
  }
}
restorePaneSizes();
for (const handle of document.querySelectorAll("[data-resize]")) bindPaneResize(handle);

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
  deleteNotebook.disabled = deletingNotebook || moving || !projects.includes(scope) || !!pendingSends.length;
  deleteNotebook.title = pendingSends.length ? "Resolve prepared deliveries before deletion" : "Delete project notebook";
  renderProjectRoster();
  renderMovePanel();
  if (!reportProjects.hidden) renderReportChoices();
}

function renderProjectRoster() {
  const roster = document.getElementById("notebook-project-list");
  const owners = [...new Set([scope, ...projects, ...workspaceProjects.map(project => project.scope), ...(route === "artifacts" ? window.hrArtifacts?.owners() || [] : []), ...(route === "conversations" ? window.hrConversations?.projects() || [] : [])])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const aggregate = isAggregateRoute(route);
  const filterable = aggregate || ["reviews","artifacts","conversations"].includes(route);
  const conversationProject = route === "conversations" ? window.hrConversations?.project() : null;
  const conversationCounts = route === "conversations" ? owners.map(owner => window.hrConversations?.waiting(owner) || 0) : null;
  const signature = JSON.stringify([conversationProject, conversationCounts, owners, scope, route, workspaceSelectedScopes && [...workspaceSelectedScopes], workspaceProjects.map(p => [p.scope,p.notes.filter(note => note.status === "pending").length])]);
  if (roster.dataset.signature === signature) return;
  roster.dataset.signature = signature;
  const buttons = owners.map(owner => {
    const button = aggregateElement("button", undefined, "workspace-link project-shortcut");
    button.append(aggregateElement("span", notebookName(owner), "project-name"));
    button.type = "button";
    button.title = owner;
    button.setAttribute("aria-label", notebookName(owner) + " — " + owner);
    const project = workspaceProjects.find(item => item.scope === owner);
    if (route === "conversations") {
      const count = window.hrConversations?.waiting(owner) || 0;
      if (count) button.append(aggregateElement("span", String(count), "nav-count"));
    } else if (project) button.append(aggregateElement("span", String(project.notes.filter(n => n.status === "pending").length), "nav-count"));
    if (route === "conversations" ? conversationProject === owner : filterable ? workspaceSelectedScopes?.size === 1 && workspaceSelectedScopes.has(owner) : owner === scope) button.setAttribute("aria-current", "page");
    button.addEventListener("click", () => {
      if (aggregate) projectScopeCommit([owner]);
      else if (route === "reviews") { workspaceSelectedScopes = new Set([owner]); renderProjectRoster(); renderReviewRows(); }
      else if (route === "artifacts") { workspaceSelectedScopes = new Set([owner]); renderProjectRoster(); window.hrArtifacts?.setScopes([owner]); }
      else if (route === "conversations") window.hrConversations?.setProject(owner);
      else switchScope(owner);
    });
    return button;
  });
  const all = aggregateElement("button", undefined, "workspace-link project-shortcut all-projects");
  all.append(aggregateElement("span", "All projects", "project-name"));
  all.type = "button";
  all.append(aggregateElement("span", String(route === "conversations" ? window.hrConversations?.waiting() || 0 : workspaceProjects.reduce((total,p) => total + p.notes.filter(n => n.status === "pending").length, 0)), "nav-count"));
  if (route === "conversations" ? !conversationProject : workspaceSelectedScopes === null) all.setAttribute("aria-current", "page");
  all.addEventListener("click", () => { if (route === "reviews") { workspaceSelectedScopes = null; renderProjectRoster(); renderReviewRows(); } else if (route === "artifacts") { workspaceSelectedScopes = null; renderProjectRoster(); window.hrArtifacts?.setScopes(null); } else if (route === "conversations") window.hrConversations?.setProject(""); else projectScopeCommit([], true); });
  if (filterable) roster.replaceChildren(all, ...buttons);
  else roster.replaceChildren(...buttons);
  document.getElementById("workspace-scope-path").textContent = workspaceSelectedScopes === null ? "All projects" : [...workspaceSelectedScopes].map(notebookName).join(", ");
  window.hrRecordControls?.sync();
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

async function request(method, path, body) {
  const response = await fetch(path, {
    method,
    headers: {
      "x-human-review-token": token,
      "x-human-review-decision": decisionToken,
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

function recordIdentifier(label, id) {
  const field = aggregateElement("small", label + ": ", "record-identifier");
  field.append(aggregateElement("code", id));
  return field;
}

function noteCopyText(note) {
  const report = note.bugReport;
  return report
    ? [note.text, "", "Expected: " + report.expected, "Actual: " + report.actual, "Steps: " + report.steps].join("\n")
    : note.text;
}

function createCopyButton(kind, value, feedback = message, fallbackContainer = null) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "note-copy note-copy-" + kind;
  const isId = kind === "id";
  const isContent = kind === "content";
  button.textContent = isContent ? "⧉ Content" : isId ? "⧉ ID" : "⧉ Ref";
  button.title = isContent ? "Copy full record content" : isId ? "Copy full note ID" : "Copy project-scoped note reference";
  button.setAttribute("aria-label", isContent ? "Copy full record content" : isId ? "Copy full note ID" : "Copy project-scoped reference");
  button.addEventListener("click", async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(value);
      feedback.textContent = isContent ? "Content copied" : isId ? "Note ID copied" : "Note reference copied";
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
  metadata.append(byline, identifiers);
  body.append(recordIdentifier(inInbox || note.bugReport ? "Report ID" : "Note ID", note.id), text, metadata);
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
    remove.addEventListener("click", () => openWorkspaceDelete({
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
  expanded.append(detailHeader, body, actions);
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
  openProjectDelete({ scope, notes, reports, handoffs }, true);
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
              if (route === "notepad" && workspaceLoaded && event.scope && workspaceProjects.some(project => project.scope === event.scope)) {
                projectScopeCommit([event.scope]);
              }
              if (event.route === "admission") navigateWorkspace("admission");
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
  const activeRoute = route === "notes" ? (view === "inbox" ? "inbox" : "notepad") : route === "tasks" ? "notepad" : route === "reports" ? "inbox" : route;
  for (const link of workspaceLinks) {
    if (link.dataset.route === activeRoute) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const aggregate = isAggregateRoute(route);
  workspace.dataset.route = route;
  document.getElementById("workspace-title").textContent = routeTitles[route] || "Activity";
  const reportView = document.getElementById("workspace-report-view");
  (reportView.closest("[data-hr-control]") || reportView.closest("label")).hidden = !["inbox", "reports"].includes(route);
  reportView.value = route === "reports" ? "reports" : "inbox";
  document.getElementById("workspace-capture").hidden = !["workspace", "notepad", "tasks"].includes(route);
  for (const id of ["workspace-note-group-tools", "workspace-assign-group"]) document.getElementById(id).hidden = !["workspace","notepad","tasks"].includes(route);
  document.getElementById("workspace-query").placeholder = "Search " + ({"needs-you":"requests", inbox:"issue reports", reports:"reports", handoffs:"handoffs", tasks:"notes", workspace:"records"}[route] || "notes") + " or IDs…";
  for (const key of ["workspace", "notes", "reviews", "admission", "conversations", "artifacts", "settings"]) {
    document.getElementById(key + "-page").hidden = key !== (aggregate ? "workspace" : route);
  }
  projectPicker.hidden = aggregate || ["reviews","artifacts","conversations"].includes(route);
  if (!aggregate) closeWorkspaceScope(false);
  document.getElementById("workspace-scope-filter").hidden = !aggregate;
  if (aggregate && !workspaceLoaded && !workspaceLoading) {
    if (route === "handoffs") document.getElementById("workspace-kind").value = "handoffs";
    void refreshAggregate();
  }
  renderAttentionCount();
  document.getElementById("sidebar-inbox-count").textContent = String(workspaceLoaded ? workspaceProjects.reduce((n,p)=>n+p.reports.filter(r=>r.status==="pending").length,0) : reports.length);
  document.documentElement.dataset.theme = preferences.theme === "dark" ? "dark" : "light";
  document.getElementById("notepad-theme").value = document.documentElement.dataset.theme;
  renderProjectRoster();
  syncSidebar();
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
  for (const key of ["appearance", "notepad", "inbox", "workflow", "views", "admission"]) {
    document.getElementById("settings-" + key).hidden = key !== settingsSection;
  }
  window.hrConversations?.setVisible(route === "conversations");
  renderSettingsPreview();
  window.hrSettingsControls?.sync();
  window.hrRecordControls?.sync();
}

function applyAggregateRouteKind(target) {
  if (route === "artifacts" && isAggregateRoute(target) && workspaceSelectedScopes) {
    const known = new Set(workspaceProjects.map(project => project.scope));
    const valid = [...workspaceSelectedScopes].filter(owner => known.has(owner));
    workspaceSelectedScopes = valid.length ? new Set(valid) : null;
  }
  if (target === route) return;
  if (route === "workspace") activityKind = document.getElementById("workspace-kind").value;
  if (!isAggregateRoute(target)) return;
  const defaults = routeDefaults(target);
  if (target === "workspace") defaults.kind = activityKind;
  for (const [key, value] of Object.entries(defaults)) document.getElementById("workspace-" + key).value = value;
  workspaceInspectorOpen = !preferences.startCollapsed;
  workspaceInspected = null;
}

function navigateWorkspace(target) {
  closeWorkspaceScope(false);
  applyAggregateRouteKind(target);
  route = target === "owner-inbox" ? "notes" : target;
  if (route === "notes") view = target === "owner-inbox" ? "inbox" : "notes";
  const url = new URL(location.href);
  url.searchParams.set("route", target);
  history.pushState(null, "", url);
  render();
  if (isAggregateRoute(target) && workspaceLoaded) {
    renderAggregateRecords();
    void refreshAggregate();
  }
  if (target === "reviews") void refreshReviews();
  if (target === "admission") window.hrAdmission?.refresh();
  if (target === "conversations") window.hrConversations?.refresh();
  if (target === "artifacts") window.hrArtifacts?.setScopes(workspaceSelectedScopes ? [...workspaceSelectedScopes] : null);
}

function syncSidebar() {
  const collapsed = workspace.classList.contains("sidebar-collapsed");
  const hideProjects = collapsed || projectsCollapsed;
  projectsToggle.hidden = collapsed;
  projectsToggle.setAttribute("aria-expanded", String(!projectsCollapsed));
  document.getElementById("notebook-project-list").hidden = hideProjects;
  document.getElementById("workspace-scope-filter").hidden = !isAggregateRoute(route);
  projectPicker.hidden = hideProjects || isAggregateRoute(route) || ["reviews","artifacts","conversations"].includes(route);
  for (const toggle of document.querySelectorAll("[data-sidebar-toggle]")) {
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    toggle.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
  }
}
projectsToggle.addEventListener("click", () => {
  closeWorkspaceScope(false);
  projectsCollapsed = !projectsCollapsed;
  syncSidebar();
});
for (const toggle of document.querySelectorAll("[data-sidebar-toggle]")) {
  toggle.addEventListener("click", () => {
    closeWorkspaceScope(false);
    workspace.classList.toggle("sidebar-collapsed");
    syncSidebar();
  });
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
window.addEventListener("hr-theme", event => {
  const theme = event.detail;
  if (theme === null) {
    window.hrAdmission?.setTheme(preferences.theme).catch(error => { message.textContent = error.message; });
    return;
  }
  if (!["light", "dark"].includes(theme) || theme === preferences.theme) return;
  preferences.theme = theme;
  document.documentElement.dataset.theme = theme;
  document.getElementById("notepad-theme").value = theme;
  window.hrSettingsControls?.sync();
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences)); } catch {}
});
document.getElementById("notepad-theme").addEventListener("change", (event) => {
  preferences.theme = event.target.value;
  window.hrAdmission?.setTheme(preferences.theme).catch(error => { message.textContent = error.message; });
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences)); } catch { message.textContent = "Settings could not be saved in this browser."; }
  renderWorkspace();
});
for (const input of settingsInputs) {
  input.addEventListener("change", () => {
    preferences[input.dataset.pref] = input.checked;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(preferences)); }
    catch { message.textContent = "Settings could not be saved in this browser."; }
    if (input.dataset.pref === "startCollapsed") {
      expandedNotes.clear();
      workspaceInspectorOpen = !preferences.startCollapsed;
      if (workspaceLoaded) renderAggregateRecords();
      const cards = [...list.querySelectorAll(".note-disclosure")];
      for (const [index, card] of cards.entries()) card.open = !preferences.startCollapsed && index === 0;
    }
    render();
  });
}
window.addEventListener("popstate", () => {
  closeWorkspaceScope(false);
  const target = new URL(location.href).searchParams.get("route") || "notes";
  applyAggregateRouteKind(target);
  route = target === "owner-inbox" ? "notes" : target;
  view = target === "owner-inbox" ? "inbox" : "notes";
  render();
  if ((isAggregateRoute(target)) && workspaceLoaded) void refreshAggregate();
  if (target === "reviews") void refreshReviews();
  if (target === "admission") window.hrAdmission?.refresh();
  if (target === "conversations") window.hrConversations?.refresh();
  if (target === "artifacts") window.hrArtifacts?.setScopes(workspaceSelectedScopes ? [...workspaceSelectedScopes] : null);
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
  const left = Math.max(12, Math.min(r.left, innerWidth - w - 12));
  const top = Math.max(12, Math.min(r.bottom + 6, innerHeight - h - 12));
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
  renderProjectRoster();
  renderAggregateRecords();
  if (!document.activeElement?.closest("#notebook-project-list")) projectScopeTrigger.focus();
}
function projectScopeSetPending(ids) {
  if (workspaceLoading || workspaceReadFailed) return;
  projectScopePending = new Set(ids);
  renderScopeRows();
}
function projectScopeToggle(owner, checked) {
  const ids = new Set(projectScopePending);
  if (checked) ids.add(owner);
  else ids.delete(owner);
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
  window.hrRecordControls?.sync();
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

const attentionLabels = { approval: "Approvals", question: "Questions", decision: "Decisions" };
function needsAttention(note) {
  return note.status === "pending" && Object.hasOwn(attentionLabels, note.attention);
}
function renderAttentionCount() {
  const count = workspaceProjects.reduce((total, project) => total + [...project.notes, ...project.reports].filter(needsAttention).length, 0);
  document.getElementById("sidebar-needs-you-count").textContent = workspaceLoaded ? String(count) : "–";
}

function aggregateDisplayStatus(record) {
  if (["done", "acknowledged"].includes(record.item.status)) return "done";
  return record.kind === "notes" && record.delivery ? "sent" : "pending";
}

function aggregateRecords(project) {
  const query = document.getElementById("workspace-query").value.trim().toLowerCase();
  const kind = document.getElementById("workspace-kind").value;
  const status = document.getElementById("workspace-status").value;
  return ["notes", "reports", "handoffs"].flatMap(type => project[type].map(item => ({
    owner: project.scope, kind: type, item,
    delivery: type === "notes" ? [...project.handoffs].reverse().find(h => h.notes.some(n => n.id === item.id))?.status : undefined,
  }))).filter(record => {
    const state = aggregateDisplayStatus(record);
    return (route !== "needs-you" || (record.kind !== "handoffs" && needsAttention(record.item)))
      && (route !== "inbox" || record.kind === "reports")
      && (kind === "all" || kind === record.kind || (kind === "reports" && !!record.item.bugReport))
      && (status === "all" || status === state)
      && (!query || [record.item.id, record.owner, aggregateRecordLabel(record), record.item.text || "", project.groups?.find(group => group.id === record.item.groupId)?.name || ""].join(" ").toLowerCase().includes(query));
  });
}

function aggregateKey(record) {
  return JSON.stringify([record.owner, record.kind, record.item.id]);
}

function noteGroups(owner) {
  return workspaceProjects.find(project => project.scope === owner)?.groups || [];
}

function groupedNoteSections(records) {
  const query = document.getElementById("workspace-query").value.trim();
  const filtered = query || document.getElementById("workspace-status").value !== "all";
  const projects = workspaceProjects.filter(project => workspaceSelectedScopes === null || workspaceSelectedScopes.has(project.scope));
  const result = [];
  for (const project of projects) {
    const owner = project.scope;
    const items = records.filter(record => record.owner === owner);
    for (const group of noteGroups(owner)) {
      const members = items.filter(record => record.kind === "notes" && record.item.groupId === group.id);
      if (members.length || (!filtered && ["notes","all"].includes(document.getElementById("workspace-kind").value))) {
        result.push({ owner: JSON.stringify(["group",owner,group.id]), project: owner, group, records: members, label: group.name });
      }
    }
    const rest = items.filter(record => record.kind !== "notes" || !noteGroups(owner).some(group => group.id === record.item.groupId));
    if (rest.length) result.push({ owner: JSON.stringify(["group",owner,null]), project: owner, group: null, records: rest, label: "" });
  }
  return result;
}

function configureRecordBand(section, band, key, searching) {
  const setExpanded = expanded => {
    section.classList.toggle("group-collapsed", !expanded);
    band.setAttribute("aria-expanded", String(expanded));
  };
  setExpanded(recordGroupExpansion.get(key) ?? searching);
  band.onclick = () => {
    const expanded = section.classList.contains("group-collapsed");
    recordGroupExpansion.set(key, expanded);
    setExpanded(expanded);
  };
}

function compareRecordTimes(a, b, sort) {
  const first = Date.parse(a), second = Date.parse(b);
  if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : 0;
  if (!Number.isFinite(second)) return -1;
  return sort === "newest" ? second - first : first - second;
}

function renderAggregateRecords() {
  const result = document.getElementById("workspace-results");
  const searching = Boolean(document.getElementById("workspace-query").value.trim());
  const all = workspaceProjects
    .filter(project => workspaceSelectedScopes === null || workspaceSelectedScopes.has(project.scope))
    .flatMap(aggregateRecords);
  const grouping = route === "needs-you" ? "attention" : document.getElementById("workspace-group").value;
  const sort = document.getElementById("workspace-sort").value;
  document.getElementById("workspace-visible-sort").value = sort;
  all.sort((a, b) => sort === "title"
    ? aggregateRecordLabel(a).localeCompare(aggregateRecordLabel(b))
    : compareRecordTimes(a.item.createdAt, b.item.createdAt, sort));
  const byGroup = new Map();
  for (const record of all) {
    const group = grouping === "attention" ? record.item.attention : grouping === "project" ? record.owner : grouping === "type" ? record.kind : grouping === "status" ? aggregateDisplayStatus(record) : "All records";
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(record);
  }
  const groups = grouping === "group" ? groupedNoteSections(all) : [...byGroup].map(([owner, records]) => ({ owner, records }));
  document.getElementById("workspace-note-grouping").value = document.getElementById("workspace-group").value;
  window.hrSettingsControls?.sync();
  if (grouping === "attention") groups.sort((a,b) => Object.keys(attentionLabels).indexOf(a.owner) - Object.keys(attentionLabels).indexOf(b.owner));
  if (grouping === "project") groups.sort((a, b) => a.owner.localeCompare(b.owner));
  if (grouping === "status") groups.sort((a,b) => ["pending","sent","done"].indexOf(a.owner)-["pending","sent","done"].indexOf(b.owner));
  const records = groups.flatMap(group => group.records);
  workspaceVisible = records;
  const inspected = records.find(record => aggregateKey(record) === workspaceInspected) || records[0];
  const displayedInspection = inspected && workspaceInspectorOpen ? aggregateKey(inspected) : null;
  workspaceInspected ??= inspected ? aggregateKey(inspected) : null;
  const active = document.activeElement;
  const sections = new Map([...result.querySelectorAll(":scope > section")].map(section => [section.dataset.group, section]));
  const nextRows = new Map();
  for (const group of groups) {
    const section = sections.get(group.owner) || aggregateElement("section");
    section.dataset.group = group.owner;
    if (!section.firstChild) {
      const band = aggregateElement("button", undefined, "record-band");
      band.type = "button";
      section.append(band);
    }
    configureRecordBand(section, section.firstChild, JSON.stringify([route, grouping, group.owner, searching]), searching);
    const label = grouping === "group"
      ? [workspaceWholeOwner() ? "" : aggregateScopeLabel(group.project), group.label].filter(Boolean).join(" · ")
      : grouping === "attention" ? attentionLabels[group.owner] : grouping === "project" ? aggregateScopeLabel(group.owner) : grouping === "status" ? ({pending:"Pending",sent:"Sent to agent",done:"Completed"}[group.owner]) : group.owner;
    section.firstChild.textContent = [label, String(group.records.length)].filter(Boolean).join("  ·  ");
    const actionBar = section.querySelector(":scope > .note-group-actions");
    const actionSignature = group.group ? JSON.stringify([group.group, group.records.length === 0]) : "";
    if (actionBar && actionBar.dataset.signature !== actionSignature) actionBar.remove();
    if (group.group && (!actionBar || !actionBar.isConnected)) {
      const actions = aggregateElement("div", undefined, "note-group-actions");
      actions.dataset.signature = actionSignature;
      for (const [action, label] of [["rename","Rename"],["remove","Remove group"]]) {
        const control = aggregateElement("button", label, "status");
        control.type = "button";
        control.addEventListener("click", () => openGroupDialog(action, group.project, group.group));
        actions.append(control);
      }
      if (!group.records.length) actions.prepend(aggregateElement("span", "No notes in this group."));
      section.append(actions);
    }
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
      const owner = aggregateElement("span", notebookName(record.owner), "record-owner"); owner.title = record.owner;
      const subject = aggregateElement("strong", aggregateRecordLabel(record), "record-subject"); subject.title = aggregateRecordLabel(record);
      const state = aggregateDisplayStatus(record);
      const status = aggregateElement("span", ({pending:"Pending",sent:record.delivery === "acknowledged" ? "Agent received" : "Sent",done:"Completed"})[state], "record-status " + state);
      const time = aggregateElement("time", record.item.createdAt ? new Date(record.item.createdAt).toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}) : "", "record-time");
      if (record.item.createdAt) { time.dateTime = record.item.createdAt; time.title = new Date(record.item.createdAt).toLocaleString(); }
      const shortId = aggregateElement("span", "#" + record.item.id.slice(0, 8), "note-short-id record-face-id");
      shortId.title = record.item.id;
      const end = aggregateElement("span", undefined, "record-end");
      end.append(time, shortId);
      button.append(owner, subject, status, end);
      button.addEventListener("click", () => {
        workspaceInspected = aggregateKey(record);
        workspaceInspectorOpen = true;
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
  if (!records.length && !groups.length) result.append(aggregateElement("p", route === "needs-you" ? "No requests need your attention in this view." : "No matching records."));
  document.getElementById("workspace-record-count").textContent = String(records.length);
  renderAggregateInspector(inspected);
  renderAggregateSelection();
}

function renderAggregateInspector(record) {
  const inspector = document.getElementById("workspace-inspector");
  inspector.replaceChildren();
  inspector.hidden = !workspaceInspectorOpen || !record;
  if (!record) {
    inspector.append(aggregateElement("p", "Select a record."));
    return;
  }
  const close = aggregateElement("button", "×", "detail-close");
  close.type = "button";
  close.setAttribute("aria-label", "Close record details");
  close.addEventListener("click", () => {
    workspaceInspectorOpen = false;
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
  if (record.item.bugReport) {
    article.append(aggregateElement("h3", "Source project"),
      aggregateElement("p", record.item.bugReport.sourceScope));
    article.append(aggregateLinkButton("View source note", record.item.bugReport.sourceScope, record.item.bugReport.sourceNoteId));
    for (const field of ["expected", "actual", "steps"]) {
      article.append(aggregateElement("h3", field), aggregateElement("p", record.item.bugReport[field]));
    }
  }
  for (const link of record.item.reportedTo || []) {
    article.append(aggregateElement("p", "Reported to " + link.scope + " · " + link.status),
      aggregateLinkButton("View linked report", link.currentScope || link.scope, link.noteId));
  }
  const open = aggregateElement("button", "Open owner notebook", "primary");
  open.type = "button";
  open.id = "workspace-open-owner";
  open.addEventListener("click", () => {
    switchScope(record.owner, "all", record.kind === "reports" ? "inbox" : "notes");
    const target = record.kind === "reports" ? "inbox" : record.kind === "handoffs" ? "handoffs" : "notepad";
    navigateWorkspace(target);
    workspaceInspectorOpen = true;
    workspaceInspected = aggregateKey(record);
    applyWorkspaceView({ scopes: [record.owner], ...routeDefaults(target) });
  });
  const actions = aggregateElement("div", undefined, "inspector-extra-actions");
  actions.append(open);
  if (window.hrArtifacts) {
    const attach = aggregateElement("button", "Attach artifact", "status");
    attach.type = "button";
    attach.addEventListener("click", () => window.hrArtifacts.attach(record.owner, { type: record.kind === "reports" ? "report" : record.kind === "handoffs" ? "handoff" : "note", id: record.item.id }));
    actions.append(attach);
  }
  article.append(actions);
  if (record.kind === "notes") {
    const membership = aggregateElement("div", undefined, "note-group-membership");
    const group = noteGroups(record.owner).find(item => item.id === record.item.groupId);
    if (group) membership.append(aggregateElement("span", "Group: " + group.name));
    const change = aggregateElement("button", "Change group", "status");
    change.type = "button";
    change.addEventListener("click", () => openGroupDialog("assign", record.owner, null, [record]));
    membership.append(change);
    article.append(membership);
    const edit = aggregateElement("button", "Edit note", "status");
    edit.type = "button";
    edit.addEventListener("click", () => openWorkspaceNote(record));
    header.append(edit);
    const send = aggregateElement("button", "Send to agent", "primary");
    send.type = "button";
    send.id = "workspace-send-one";
    send.dataset.record = aggregateKey(record);
    send.disabled = !canSendSingleRecord(record);
    send.addEventListener("click", () => openAggregateBatch("send", record));
    footer.append(send);
  }
  if (record.kind !== "handoffs") {
    renderAttentionControl(article, record);
    renderAggregateNoteActions(actions, record, header);
  } else {
    const status = aggregateElement("small");
    status.setAttribute("role", "status");
    actions.append(createCopyButton("content", record.item.notes.map(noteCopyText).join("\n\n"), status), status);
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
      await refreshAggregate();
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
  const project = workspaceProjects.find(item => item.scope === owner && [...item.notes, ...item.reports].some(note => note.id === id)) ||
    workspaceProjects.find(item => [...item.notes, ...item.reports].some(note => note.id === id));
  const kind = project?.notes.some(item => item.id === id) ? "notes" : "reports";
  const item = project?.[kind].find(item => item.id === id);
  button.disabled = !item;
  button.addEventListener("click", () => {
    if (route !== "workspace") navigateWorkspace("workspace");
    workspaceInspectorOpen = true;
    workspaceInspected = aggregateKey({ owner: project.scope, kind, item });
    applyWorkspaceView({ scopes: [project.scope], query: "", kind: "all", status: "all", group: "project", sort: "oldest" });
    document.getElementById("workspace-inspector").querySelector("h2").setAttribute("tabindex", "-1");
    document.getElementById("workspace-inspector").querySelector("h2").focus();
  });
  return button;
}

function renderAggregateNoteActions(inspector, record, header = inspector) {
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
      await refreshAggregate();
      document.getElementById("workspace-read-status").textContent = "Status saved in " + record.owner;
    } catch (error) { status.textContent = error.message; change.disabled = false; }
  });
  header.append(change);
  if (record.kind === "notes" || record.kind === "reports") {
    const remove = aggregateElement("button", record.kind === "reports" ? "Delete report" : "Delete note", "status delete");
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
    renderAttentionCount();
    renderAggregateScopes();
    renderProjectRoster();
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
document.getElementById("workspace-report-view").addEventListener("change", event => {
  const query = document.getElementById("workspace-query").value;
  const status = document.getElementById("workspace-status").value;
  navigateWorkspace(event.target.value);
  document.getElementById("workspace-query").value = query;
  document.getElementById("workspace-status").value = status;
  renderAggregateRecords();
});
document.getElementById("workspace-visible-sort").addEventListener("change", event => {
  document.getElementById("workspace-sort").value = event.target.value;
  renderAggregateRecords();
});
for (const id of ["workspace-query", "workspace-kind", "workspace-status", "workspace-group", "workspace-sort"]) {
  document.getElementById(id).addEventListener("input", renderAggregateRecords);
}

function renderWorkspaceViews() {
  const select = document.getElementById("workspace-saved-views");
  const selected = select.value;
  select.replaceChildren(new Option("Choose view", ""), ...workspaceSavedViews.map(view => new Option(view.name, view.name)));
  select.value = selected;
  window.hrSettingsControls?.sync();
}

function applyWorkspaceView(view) {
  workspaceSelectedScopes = view.scopes === null ? null : new Set(view.scopes);
  for (const key of ["query", "kind", "status", "group", "sort"]) document.getElementById("workspace-" + key).value = view[key];
  renderAggregateScopes();
  renderProjectRoster();
  renderAggregateRecords();
  window.hrSettingsControls?.sync();
}

document.getElementById("workspace-reset").addEventListener("click", () =>
  applyWorkspaceView({ scopes: null, ...routeDefaults(route) }));
document.getElementById("workspace-restore-view").addEventListener("click", () => {
  const view = workspaceSavedViews.find(item => item.name === document.getElementById("workspace-saved-views").value);
  if (view) {
    navigateWorkspace("workspace");
    applyWorkspaceView(view);
  }
});
document.getElementById("workspace-save-view").addEventListener("submit", async event => {
  event.preventDefault();
  const name = document.getElementById("workspace-view-name").value.trim();
  if (!name) return;
  const view = { scopes: workspaceSelectedScopes === null ? null : [...workspaceSelectedScopes] };
  for (const key of ["query", "kind", "status", "group", "sort"]) view[key] = document.getElementById("workspace-" + key).value;
  const status = document.getElementById("workspace-view-status");
  try {
    const state = await request("POST", "/api/notepad/workspace/view", { name, view });
    workspaceSavedViews = state.views;
    renderWorkspaceViews();
    document.getElementById("workspace-saved-views").value = name;
    window.hrSettingsControls?.sync();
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

function bulkProjectRecords() {
  const owner = document.getElementById("workspace-bulk-project").value;
  const project = workspaceProjects.find(item => item.scope === owner);
  return project ? project.notes.map(item => ({ owner, kind: "notes", item })) : [];
}

function renderProjectBulkSelection() {
  const select = document.getElementById("workspace-bulk-project");
  const check = document.getElementById("workspace-select-project");
  const current = select.value;
  const signature = JSON.stringify(workspaceProjects.map(p => [p.scope, p.notes.length]));
  if (select.dataset.signature !== signature) {
    select.replaceChildren(new Option("Choose project", ""), ...workspaceProjects.map(project =>
      new Option(aggregateScopeLabel(project.scope) + " · " + project.notes.length, project.scope)));
    select.dataset.signature = signature;
    select.value = current;
  }
  const sole = workspaceWholeOwner();
  if (sole && select.dataset.scope !== sole.scope) select.value = sole.scope;
  select.dataset.scope = sole?.scope || "";
  const records = bulkProjectRecords();
  const selected = records.filter(record => workspaceSelection.has(aggregateKey(record))).length;
  const blocked = workspaceBusy || workspaceLoading || workspaceReadFailed;
  check.checked = records.length > 0 && selected === records.length;
  check.indeterminate = selected > 0 && !check.checked;
  check.disabled = blocked || !records.length;
  select.disabled = blocked || !workspaceProjects.length;
  const tools = select.closest(".project-bulk-tools");
  tools.hidden = !["workspace", "notepad", "tasks", "reports"].includes(route);
  window.hrSettingsControls?.sync();
  window.hrRecordControls?.sync();
}

document.getElementById("workspace-bulk-project").addEventListener("change", () => {
  document.getElementById("workspace-project-selection-message").textContent = "";
  renderProjectBulkSelection();
});
document.getElementById("workspace-select-project").addEventListener("change", event => {
  const records = bulkProjectRecords();
  const added = records.filter(record => !workspaceSelection.has(aggregateKey(record))).length;
  const message = document.getElementById("workspace-project-selection-message");
  if (event.target.checked && workspaceSelection.size + added > 100) {
    message.textContent = "Selection limit is 100 notes. Clear some selections or select a smaller set.";
  } else {
    for (const record of records) setAggregateSelected(record, event.target.checked);
    message.textContent = "";
  }
  renderAggregateSelection();
});

function renderAggregateSelection() {
  const singleSend = document.getElementById("workspace-send-one");
  if (singleSend) {
    const inspected = workspaceVisible.find(record => aggregateKey(record) === singleSend.dataset.record);
    singleSend.disabled = !inspected || !canSendSingleRecord(inspected);
  }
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
  document.getElementById("workspace-assign-group").disabled = blocked;
  document.getElementById("workspace-create-group").disabled = workspaceBusy || workspaceLoading || workspaceReadFailed;
  document.getElementById("workspace-send").disabled = blocked;
  document.getElementById("workspace-send").textContent = count ? "Send to agent (" + count + ")" : "Send to agent";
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
  renderProjectBulkSelection();
  document.getElementById("workspace-move-all").hidden = !wholeOwner || route === "needs-you";
  const deleteProject = document.getElementById("workspace-delete-project");
  deleteProject.hidden = !wholeOwner || route === "needs-you";
  deleteProject.disabled = !wholeOwner || workspaceBusy || workspaceLoading || workspaceReadFailed || !!wholeOwner.pendingSends?.length;
  document.getElementById("workspace-selected-projects").hidden = !count && !workspaceLastRemoved;
  const ledger = document.getElementById("workspace-owner-ledger");
  for (const details of ledger.querySelectorAll("details[open]")) workspaceOpenOwners.add(details.dataset.workspaceOwner);
  ledger.replaceChildren(...[...groups].map(([owner, records]) => renderAggregateOwner(owner, records, visible)));
  renderPendingSends();
  window.hrRecordControls?.sync();
}

function workspaceWholeOwner() {
  const owners = workspaceProjects.filter(project => workspaceSelectedScopes === null || workspaceSelectedScopes.has(project.scope));
  return owners.length === 1 ? owners[0] : null;
}

function canSendSingleRecord(record) {
  const key = aggregateKey(record);
  const project = workspaceProjects.find(item => item.scope === record.owner);
  return !workspaceBusy && !workspaceLoading && !workspaceReadFailed && !workspaceUncertain.has(key)
    && !!project?.notes.some(note => note.id === record.item.id)
    && !project.pendingSends?.some(intent => intent.notes.some(note => note.id === record.item.id));
}

function openAggregateBatch(mode, singleRecord = null) {
  const button = document.getElementById("workspace-" + mode);
  if (singleRecord ? !canSendSingleRecord(singleRecord) : button.disabled) return;
  const whole = mode === "move-all" ? workspaceWholeOwner() : null;
  if (mode === "move-all" && !whole) return;
  const groups = singleRecord ? new Map([[singleRecord.owner,[singleRecord]]]) : whole ? new Map([[whole.scope, whole.notes.map(item => ({ owner: whole.scope, kind: "notes", item }))]]) : aggregateOwnerGroups();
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
  showDialog(document.getElementById("workspace-batch-dialog"));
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
  closeDialog(document.getElementById("workspace-batch-dialog"));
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
  document.getElementById("workspace-project-selection-message").textContent = "";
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
  closeDialog(document.getElementById("workspace-batch-dialog"));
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
let workspaceNewOwner = null;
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
  if (owner === workspaceNewOwner && !workspaceProjects.some(project => project.scope === owner)) return;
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
  const owners = workspaceProjects.map(project => project.scope);
  workspaceNewOwner = !record && !owners.includes(scope) ? scope : null;
  renderScopeOptions(workspaceNoteOwner, workspaceNewOwner ? [...owners, workspaceNewOwner] : owners, true);
  if (workspaceNewOwner) {
    const option = [...workspaceNoteOwner.options].find(item => item.value === workspaceNewOwner);
    option.textContent += " (new notebook)";
  }
  workspaceNoteOwner.value = record?.owner || (route === "notepad" ? workspaceWholeOwner()?.scope || (!owners.length ? workspaceNewOwner : "") || "" : "");
  workspaceNoteOwner.disabled = !!record;
  restoreWorkspaceDraft();
  syncCaptureGroup();
  showDialog(workspaceNoteDialog);
  (record ? workspaceNoteText : workspaceNoteOwner).focus();
}

async function saveWorkspaceNote(event) {
  event.preventDefault();
  if (workspaceNoteSaving) return;
  const owner = workspaceNoteOwner.value;
  const text = workspaceNoteText.value;
  if (!workspaceProjects.some(project => project.scope === owner) && owner !== workspaceNewOwner) {
    workspaceNoteMessage.textContent = "Choose a project.";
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
    const result = await request(record ? "PATCH" : "POST", path, record ? { text, expectedUpdatedAt: workspaceDraftBase } : { text, author: "user", existingScope: owner !== workspaceNewOwner, groupId: document.getElementById("workspace-capture-group").value || null });
    persistWorkspaceDraft(null);
    await workspaceDraftWrites;
    workspaceInspected = aggregateKey({ owner, kind: "notes", item: result.note });
    workspaceInspectorOpen = true;
    if (owner === workspaceNewOwner && workspaceSelectedScopes) workspaceSelectedScopes.add(owner);
    closeDialog(workspaceNoteDialog);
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
workspaceNoteOwner.addEventListener("change", () => { restoreWorkspaceDraft(); syncCaptureGroup(); });
workspaceNoteText.addEventListener("input", () => {
  workspaceNoteText.setCustomValidity("");
  persistWorkspaceDraft(workspaceNoteText.value);
});
workspaceNoteForm.addEventListener("submit", saveWorkspaceNote);
workspaceNoteClose.addEventListener("click", () => closeDialog(workspaceNoteDialog));
workspaceNoteDiscard.addEventListener("click", () => {
  if (!workspaceNoteOwner.value || !window.confirm("Discard this unsaved draft?")) return;
  persistWorkspaceDraft(null);
  restoreWorkspaceDraft();
});
workspaceNoteDialog.addEventListener("cancel", event => {
  if (workspaceNoteSaving) event.preventDefault();
});


const projectDeleteDialog = document.getElementById("workspace-project-delete-dialog");
const projectDeleteConfirm = document.getElementById("workspace-project-delete-confirm");
const projectDeleteCancel = document.getElementById("workspace-project-delete-cancel");
let projectDeleteSnapshot = null;

document.getElementById("workspace-delete-project").addEventListener("click", () => {
  const project = workspaceWholeOwner();
  if (!project || workspaceBusy || workspaceLoading || workspaceReadFailed || project.pendingSends?.length) return;
  openProjectDelete(project);
});
function openProjectDelete(project, local = false) {
  const expected = { notes: project.notes.length, reports: project.reports.length, handoffs: project.handoffs.length };
  projectDeleteSnapshot = { owner: project.scope, expected, local };
  document.getElementById("workspace-project-delete-summary").textContent =
    project.scope + " · " + expected.notes + " notes · " + expected.reports + " reports · " + expected.handoffs + " handoffs.";
  document.getElementById("workspace-project-delete-message").textContent = "";
  showDialog(projectDeleteDialog);
}
projectDeleteCancel.addEventListener("click", () => { projectDeleteSnapshot = null; closeDialog(projectDeleteDialog); });
projectDeleteDialog.addEventListener("cancel", event => {
  if (projectDeleteConfirm.disabled) event.preventDefault();
  else projectDeleteSnapshot = null;
});
document.getElementById("workspace-project-delete-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!projectDeleteSnapshot || projectDeleteConfirm.disabled) return;
  const { owner, expected, local } = projectDeleteSnapshot;
  deletingNotebook = true;
  projectDeleteConfirm.disabled = projectDeleteCancel.disabled = true;
  try {
    await request("DELETE", "/api/notepad/scope?scope=" + encodeURIComponent(owner), { expected });
    if (local) {
      drafts.delete(owner);
      projects = projects.filter(item => item !== owner);
      if (scope === owner) {
        input.value = "";
        notes = [];
        reports = [];
        handoffs = [];
        selectedIds.clear();
        if (projects.length) switchScope(projects[0]);
        else { render(); renderProjects(); }
      }
    }
    for (const [key, record] of workspaceSelection) if (record.owner === owner) workspaceSelection.delete(key);
    if (workspaceLastRemoved?.owner === owner) workspaceLastRemoved = null;
    workspaceSelectedScopes = null;
    workspaceInspected = null;
    workspaceInspectorOpen = false;
    projectDeleteSnapshot = null;
    closeDialog(projectDeleteDialog);
    if (!local || workspaceLoaded) await refreshAggregate();
    document.getElementById("workspace-read-status").textContent = "Notebook deleted";
    void refresh();
  } catch (error) {
    document.getElementById("workspace-project-delete-message").textContent = error.message;
  } finally {
    deletingNotebook = false;
    projectDeleteConfirm.disabled = projectDeleteCancel.disabled = false;
    renderProjects();
  }
});

const workspaceDeleteDialog = document.getElementById("workspace-delete-dialog");
const workspaceDeleteConfirm = document.getElementById("workspace-delete-confirm");
const workspaceDeleteCancel = document.getElementById("workspace-delete-cancel");
let workspaceDeleting = null;

function openWorkspaceDelete(record, local = false) {
  workspaceDeleting = { record, local };
  const report = record.item.bugReport;
  const noun = record.kind === "reports" ? "report" : "note";
  document.getElementById("workspace-delete-title").textContent = "Delete this " + noun + "?";
  document.getElementById("workspace-delete-warning").textContent = [
    "This permanently deletes the " + noun + ". Submission history and previously sent handoff snapshots are retained.",
    report ? "The source note (" + report.sourceNoteId + "), if present, is not deleted; its report link will show that the report was removed." : "",
    record.item.reportedTo?.length ? "Linked issue reports remain, but their source note will no longer exist." : "",
  ].filter(Boolean).join(" ");

  document.getElementById("workspace-delete-summary").textContent = record.owner + " · " + record.item.id + " · " + aggregateRecordLabel(record);
  document.getElementById("workspace-delete-message").textContent = "";
  showDialog(workspaceDeleteDialog);
}
workspaceDeleteCancel.addEventListener("click", () => { workspaceDeleting = null; closeDialog(workspaceDeleteDialog); });
workspaceDeleteDialog.addEventListener("cancel", event => {
  if (workspaceDeleteConfirm.disabled) event.preventDefault();
  else workspaceDeleting = null;
});
document.getElementById("workspace-delete-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!workspaceDeleting || workspaceDeleteConfirm.disabled) return;
  const { record, local } = workspaceDeleting;
  workspaceDeleteConfirm.disabled = workspaceDeleteCancel.disabled = true;
  try {
    await request("DELETE", aggregateNotePath(record), { expectedUpdatedAt: record.item.updatedAt });
    if (scope === record.owner) {
      notes = notes.filter(item => item.id !== record.item.id);
      reports = reports.filter(item => item.id !== record.item.id);
      selectedIds.delete(record.item.id);
      render();
    }
    workspaceSelection.delete(aggregateKey(record));
    workspaceDeleting = null;
    closeDialog(workspaceDeleteDialog);
    if (!local || workspaceLoaded) await refreshAggregate();
    document.getElementById("workspace-read-status").textContent = "Record deleted in " + record.owner;
    if (local) message.textContent = record.kind === "reports" ? "Report deleted" : "Note deleted";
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
  showDialog(workspaceReportDialog);
}

document.getElementById("workspace-report-cancel").addEventListener("click", () => closeDialog(workspaceReportDialog));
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
    closeDialog(workspaceReportDialog);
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

let reviewRecords = [];
let inspectedReview = null;
const reviewStatusLabels = { open: "Open", "feedback-waiting": "Feedback waiting", idle: "Idle" };
function reviewTitle(review) {
  return review.target.split("/").filter(Boolean).at(-1) || review.target;
}
function reviewAction(review) {
  if (review.activePath) return reviewLink(review.activePath, "Open native editor");
  const open = aggregateElement("button", "Prepare native editor", "primary");
  open.type = "button";
  open.addEventListener("click", () => void prepareNativeReview(review.target, review.owner));
  return open;
}
function renderReviewInspector(review) {
  const pane = document.getElementById("review-inspector");
  pane.replaceChildren();
  pane.hidden = !review;
  if (!review) return;
  const header = aggregateElement("header", undefined, "inspector-header");
  const close = aggregateElement("button", "×", "detail-close");
  close.type = "button";
  close.setAttribute("aria-label", "Close review details");
  close.addEventListener("click", () => {
    inspectedReview = null;
    renderReviewRows();
    document.querySelectorAll("[data-review-record]").forEach(row => { if (row.dataset.reviewRecord === review.key) row.focus(); });
  });
  header.append(close, aggregateElement("span", "Record details"));
  const body = aggregateElement("div", undefined, "inspector-body");
  const article = aggregateElement("article");
  const meta = aggregateElement("div", undefined, "inspector-meta");
  meta.append(aggregateElement("strong", review.owner ? notebookName(review.owner) : "Unassigned"),
    aggregateElement("small", review.owner || "No project owner"), recordIdentifier("Review ID", review.key));
  article.append(aggregateElement("h2", reviewTitle(review)), meta,
    aggregateElement("h3", "Artifact"), aggregateElement("p", review.target),
    aggregateElement("h3", "Review mode"), aggregateElement("p", review.mode));
  if (review.submissionRevision) article.append(aggregateElement("p", "Submission revision " + review.submissionRevision));
  const copyStatus = aggregateElement("small");
  copyStatus.setAttribute("role", "status");
  const copyText = [reviewTitle(review), "Review ID: " + review.key, "Project: " + (review.owner || "Unassigned"),
    "Artifact: " + review.target, "Review mode: " + review.mode, "Status: " + review.status,
    review.submissionRevision && "Submission revision: " + review.submissionRevision].filter(Boolean).join("\n");
  article.append(createCopyButton("content", copyText, copyStatus), copyStatus);
  body.append(article);
  const footer = aggregateElement("footer", undefined, "inspector-footer");
  footer.append(aggregateElement("span", reviewStatusLabels[review.status] || review.status),
    aggregateElement("span", undefined, "toolbar-spacer"), reviewAction(review));
  pane.append(header, body, footer);
  window.hrRecordControls?.sync();
}
function renderReviewRows() {
  const list = document.getElementById("review-list");
  const query = document.getElementById("review-query").value.toLowerCase().trim();
  const filter = document.getElementById("review-filter").value;
  const sort = document.getElementById("review-sort").value;
  const visible = reviewRecords.filter(review =>
    (workspaceSelectedScopes === null || workspaceSelectedScopes.has(review.owner)) &&
    (filter === "all" || review.status === filter) &&
    (!query || [review.key, review.target, review.owner, review.mode].join(" ").toLowerCase().includes(query)))
    .sort((a, b) => compareRecordTimes(a.updatedAt, b.updatedAt, sort));
  list.replaceChildren();
  for (const state of ["open", "feedback-waiting", "idle"]) {
    const records = visible.filter(review => review.status === state);
    if (!records.length) continue;
    const section = aggregateElement("section");
    const band = aggregateElement("button", reviewStatusLabels[state] + "  " + records.length, "record-band");
    band.type = "button";
    configureRecordBand(section, band, JSON.stringify(["reviews", state, Boolean(query)]), Boolean(query));
    section.append(band);
    for (const review of records) {
      const row = aggregateElement("div", undefined, "workspace-aggregate-row review-row");
      const button = aggregateElement("button", undefined, "workspace-record");
      button.type = "button";
      button.dataset.reviewRecord = review.key;
      button.setAttribute("aria-pressed", String(inspectedReview === review.key));
      const subject = aggregateElement("strong", reviewTitle(review), "record-subject");
      subject.title = review.target;
      const timestamp = review.updatedAt ? new Date(review.updatedAt) : null;
      const shortId = aggregateElement("span", "#" + review.key.slice(0, 8), "note-short-id record-face-id");
      shortId.title = review.key;
      const end = aggregateElement("span", undefined, "record-end");
      const time = aggregateElement("time", timestamp && !Number.isNaN(timestamp.valueOf()) ? timestamp.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}) : "", "record-time");
      if (timestamp && !Number.isNaN(timestamp.valueOf())) {
        time.dateTime = review.updatedAt;
        time.title = timestamp.toLocaleString();
      }
      end.append(time, shortId);
      button.append(aggregateElement("span", review.owner ? notebookName(review.owner) : "Unassigned", "record-owner"),
        subject, aggregateElement("span", reviewStatusLabels[state], "record-status"), end);
      button.addEventListener("click", () => {
        inspectedReview = review.key;
        for (const rowButton of list.querySelectorAll("[data-review-record]")) rowButton.setAttribute("aria-pressed", String(rowButton === button));
        renderReviewInspector(review);
      });
      row.append(button); section.append(row);
    }
    list.append(section);
  }
  if (!visible.length) list.append(aggregateElement("p", "No matching reviews."));
  document.getElementById("review-count").textContent = visible.length + " records";
  renderReviewInspector(visible.find(review => review.key === inspectedReview));
  window.hrSettingsControls?.sync();
  window.hrRecordControls?.sync();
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
    reviewRecords = result.reviews;
    renderReviewRows();
    status.textContent = result.reviews.length + " registered reviews";
  } catch (error) { status.textContent = "Could not load reviews: " + error.message; }
  finally { reviewsLoading = false; }
}

async function prepareNativeReview(target, owner) {
  const status = document.getElementById("review-create-dialog").open ? document.getElementById("review-create-status") : document.getElementById("review-status");
  try {
    const result = await request("POST", "/api/session", { target, ...(owner ? { reviewOwner: owner } : {}) });
    closeDialog(document.getElementById("review-create-dialog"));
    const link = reviewLink(result.path, "Open native editor");
    document.getElementById("review-launch").replaceChildren(link);
    await refreshReviews();
    link.focus();
  } catch (error) { status.textContent = error.message; }
}
document.getElementById("reviews-refresh").addEventListener("click", refreshReviews);
document.getElementById("review-query").addEventListener("input", renderReviewRows);
document.getElementById("review-filter").addEventListener("change", renderReviewRows);
document.getElementById("review-sort").addEventListener("change", renderReviewRows);
document.getElementById("review-reset").addEventListener("click", () => {
  document.getElementById("review-query").value = "";
  document.getElementById("review-filter").value = "all";
  document.getElementById("review-sort").value = "newest";
  renderReviewRows();
});
document.getElementById("review-new").addEventListener("click", () => {
  document.getElementById("review-create-status").textContent = "";
  const owner = document.getElementById("review-owner");
  if (workspaceSelectedScopes?.size === 1) owner.value = [...workspaceSelectedScopes][0];
  showDialog(document.getElementById("review-create-dialog"));
});
document.getElementById("review-create-cancel").addEventListener("click", () => closeDialog(document.getElementById("review-create-dialog")));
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

window.hrConversations?.init({ roster: renderProjectRoster });
window.hrArtifacts?.init({
  request, name: notebookName, scope: () => scope,
  owners: () => [...new Set([scope,...projects,...workspaceProjects.map(project=>project.scope)])],
  roster: renderProjectRoster, navigate: navigateWorkspace,
  setScopes: scopes => { workspaceSelectedScopes = scopes ? new Set(scopes) : null; renderProjectRoster(); },
});
if (route === "artifacts") window.hrArtifacts?.setScopes(workspaceSelectedScopes ? [...workspaceSelectedScopes] : null);

const groupControl = id => document.getElementById("workspace-group-" + id);
let groupOperation = null;
let groupSaving = false;

function emptyGroupOption() {
  const option = new Option("", "");
  option.setAttribute("aria-label", "No group");
  return option;
}

function syncCaptureGroup() {
  const select = document.getElementById("workspace-capture-group");
  select.replaceChildren(emptyGroupOption(), ...noteGroups(workspaceNoteOwner.value).map(group => new Option(group.name, group.id)));
  document.getElementById("workspace-capture-group-label").hidden = !!workspaceEditing;
  select.disabled = !!workspaceEditing;
}

function groupDestinationChanged() {
  const creating = groupControl("destination").value === "new";
  groupControl("name-label").hidden = !creating;
  groupControl("name").required = creating;
}

function openGroupDialog(action, owner = "", group = null, records = []) {
  if (workspaceBusy || workspaceLoading || workspaceReadFailed || groupSaving) return;
  groupOperation = { action, group, records };
  groupControl("title").textContent = ({create:"New group",assign:"Group notes",rename:"Rename group",remove:"Remove group"})[action];
  groupControl("summary").textContent = action === "remove" ? "Remove “" + group.name + "”? Every note remains in this project without a group." : action === "assign" ? records.length + " selected notes. Project ownership stays unchanged." : "";
  groupControl("error").textContent = "";
  groupControl("confirm").textContent = action === "remove" ? "Remove group" : "Save";
  groupControl("confirm").className = action === "remove" ? "status delete confirm" : "primary";
  groupControl("confirm").disabled = false;
  const owners = [...new Set(records.map(record => record.owner))];
  const projects = [...new Set([...workspaceProjects.map(project => project.scope), scope])];
  renderScopeOptions(groupControl("owner"), projects, true);
  groupControl("owner").value = owner || workspaceWholeOwner()?.scope || (projects.length === 1 ? projects[0] : "");
  groupControl("owner").disabled = action !== "create";
  groupControl("owner-label").hidden = false;
  groupControl("destination-label").hidden = action !== "assign";
  groupControl("destination").disabled = action !== "assign";
  groupControl("destination").replaceChildren(emptyGroupOption(), ...noteGroups(owner).map(item => new Option(item.name,item.id)), new Option("＋ Create new group","new"));
  if (action === "assign" && records.length && records.every(record => record.item.groupId === records[0].item.groupId)) groupControl("destination").value = records[0].item.groupId || "";
  groupControl("name").value = action === "rename" ? group.name : "";
  groupControl("name-label").hidden = !["create","rename"].includes(action);
  groupControl("name").required = ["create","rename"].includes(action);
  if (action === "assign") groupDestinationChanged();
  if (owners.length > 1) {
    groupControl("summary").textContent = "Select notes from one project at a time. No notes will be changed.";
    groupControl("confirm").disabled = true;
    groupControl("destination-label").hidden = true;
    groupControl("name-label").hidden = true;
    groupControl("name").required = false;
  }
  showDialog(groupControl("dialog"));
}

async function saveNoteGroup(event) {
  event.preventDefault();
  if (groupSaving || !groupOperation) return;
  const { action, group, records } = groupOperation;
  if (new Set(records.map(record => record.owner)).size > 1) return;
  const owner = groupControl("owner").value;
  const destination = groupControl("destination").value;
  const body = { action };
  if (["create","rename"].includes(action) || action === "assign" && destination === "new") body.name = groupControl("name").value.trim();
  if (["rename","remove"].includes(action)) body.groupId = group.id;
  if (action === "assign") {
    body.noteIds = records.map(record => record.item.id);
    if (destination !== "new") body.groupId = destination || null;
  }
  groupSaving = true;
  groupControl("confirm").disabled = groupControl("cancel").disabled = true;
  try {
    await request("POST", "/api/notepad/groups?scope=" + encodeURIComponent(owner), body);
    closeDialog(groupControl("dialog"));
    await refreshAggregate();
    document.getElementById("workspace-read-status").textContent = workspaceReadFailed ? "Group saved; refresh to see it." : "Group updated";
  } catch (error) { groupControl("error").textContent = error.message; }
  finally { groupSaving = false; groupControl("confirm").disabled = groupControl("cancel").disabled = false; }
}

document.getElementById("workspace-note-grouping").addEventListener("change", event => {
  document.getElementById("workspace-group").value = event.target.value;
  renderAggregateRecords();
});
document.getElementById("workspace-create-group").addEventListener("click", () => openGroupDialog("create"));
document.getElementById("workspace-assign-group").addEventListener("click", () => {
  const records = [...workspaceSelection.values()];
  if (records.length) openGroupDialog("assign", records[0].owner, null, records);
});
groupControl("destination").addEventListener("change", groupDestinationChanged);
groupControl("form").addEventListener("submit", saveNoteGroup);
groupControl("cancel").addEventListener("click", () => closeDialog(groupControl("dialog")));
groupControl("dialog").addEventListener("cancel", event => { if (groupSaving) event.preventDefault(); });
