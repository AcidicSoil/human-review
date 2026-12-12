import { createInspector } from "./inspector-client.js";
import { createSelectionLedger } from "./selection-ledger.js";
import { notebookName, renderScopeOptions, recordIdentifier, aggregateElement, compareRecordTimes, createCopyButton, aggregateRecordLabel, aggregateDisplayStatus, aggregateKey, aggregateNotePath, createPriorityBadge, bindRecordContextMenu, priorityMenuActions } from "./record-ui.js";
import { createNotebook } from "./notebook-client.js";
import { createScopePicker } from "./scope-picker.js";
import { createReviews } from "./reviews-client.js";
const showDialog = dialog => window.hrDialogs?.open(dialog) ?? dialog.showModal();
const closeDialog = dialog => window.hrDialogs?.close(dialog) ?? dialog.close();
const token = document.body.dataset.token;
const decisionToken = document.body.dataset.decisionToken;
const projectPicker = document.getElementById("project-notebooks");
const message = document.getElementById("message");
let workspaceProjects = [];
let workspaceSelectedScopes = null;
let workspaceReviewGroups = [];
let workspaceGroupMembers = null;
const savedGroupFilter = document.getElementById("workspace-review-group-filter");
let workspaceInspected = null;
let workspaceInspectorOpen = true;
let workspaceLoaded = false;
let workspaceLoading = false;
let workspaceVisible = [];
const workspaceSelection = new Map();
const workspaceUncertain = new Set();
const workspaceSendOperations = new Map();
let workspaceLastRemoved = null;
let workspaceBatch = null;
let workspaceBusy = false;
let workspaceReadFailed = false;
let workspaceSavedViews = [];
const workspaceRows = new Map();
const recordGroupExpansion = new Map();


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
const routeAliases = { workspace: "inbox", notepad: "inbox", tasks: "inbox", reports: "inbox", handoffs: "inbox", conversations: "inbox", "project-records": "inbox", admission: "needs-you", "owner-inbox": "notes" };
const canonicalRoute = value => Object.hasOwn(routeAliases, value) ? routeAliases[value] : value;
const initialRoute = new URL(location.href).searchParams.get("route") || "needs-you";
let route = canonicalRoute(initialRoute);
if (initialRoute !== route || !new URL(location.href).searchParams.has("route")) {
  const url = new URL(location.href);
  url.searchParams.set("route", route);
  history.replaceState(null, "", url);
}
const inboxKinds = { all: "all", notes: "notes", inbox: "reports", reports: "reports", conversations: "conversations", handoffs: "handoffs" };
const defaultInboxView = value => value === "notepad" || value === "tasks" ? "notes" : value === "reports" ? "reports" : value === "handoffs" ? "handoffs" : "all";
let inboxView = defaultInboxView(initialRoute);
let settingsSection = "appearance";
function noteGroupRoute(value) { return value === "inbox"; }
function activeSavedGroup() { return noteGroupRoute(route) && workspaceGroupMembers !== null; }
function groupProjects() {
  return activeSavedGroup() ? workspaceProjects.filter(project => workspaceGroupMembers.has(project.scope)) : workspaceProjects;
}
function matchesSavedGroup(owner, item) { return !activeSavedGroup() || Boolean(workspaceGroupMembers.get(owner)?.has(item.id)); }
function groupNotes(project) { return project.notes.filter(item => matchesSavedGroup(project.scope, item)); }
function updateGroupMembers() {
  const chosen = savedGroupFilter.value;
  workspaceGroupMembers = chosen ? new Map() : null;
  if (!chosen) return;
  for (const entry of workspaceReviewGroups) {
    if (chosen !== "grouped" && entry.id !== chosen) continue;
    for (const { owner, noteId } of entry.members) {
      if (!workspaceGroupMembers.has(owner)) workspaceGroupMembers.set(owner, new Set());
      workspaceGroupMembers.get(owner).add(noteId);
    }
  }
}
function clearGroupSelection() {
  workspaceSelection.clear();
  workspaceLastRemoved = null;
  workspaceInspected = null;
}
function resetSavedGroup() {
  if (!savedGroupFilter.value) return;
  savedGroupFilter.value = "";
  workspaceGroupMembers = null;
  workspaceSelectedScopes = null;
  clearGroupSelection();
}
function syncSavedGroups() {
  const previous = savedGroupFilter.value;
  const options = [["", "All notes"], ["grouped", "All grouped notes"], ...workspaceReviewGroups.toSorted((a,b) => a.name.localeCompare(b.name)).map(entry => [entry.id, entry.name])];
  const signature = JSON.stringify(options);
  if (savedGroupFilter.dataset.signature !== signature) {
    savedGroupFilter.replaceChildren(...options.map(([value,label]) => new Option(label,value)));
    savedGroupFilter.value = options.some(([value]) => value === previous) ? previous : "";
    savedGroupFilter.dataset.signature = signature;
  }
  if (previous !== savedGroupFilter.value) { workspaceSelectedScopes = null; clearGroupSelection(); }
  updateGroupMembers();
}
function isAggregateRoute(value) { return canonicalRoute(value) === "inbox"; }
function routeDefaults(value) {
  return { kind: inboxKinds[defaultInboxView(value)], query: "", status: "all",
    group: value === "workspace" ? "project" : value === "tasks" || value === "reports" ? "status" : "group", sort: value === "workspace" ? "oldest" : "newest" };
}
workspaceInspectorOpen = !preferences.startCollapsed;
if (isAggregateRoute(initialRoute)) {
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

function renderProjectRoster() {
  const roster = document.getElementById("notebook-project-list");
  const count = document.getElementById("conversation-count");
  const pending = workspaceProjects.reduce((total, project) => total + [...project.notes, ...project.reports].filter(item => item.status === "pending").length, 0) + (window.hrConversations?.waiting() || 0);
  count.textContent = String(pending);
  count.hidden = !pending;
  const owners = activeSavedGroup() ? groupProjects().map(project => project.scope).toSorted((a,b) => a.localeCompare(b)) : [...new Set([notebook.scope, ...notebook.projects, ...workspaceProjects.map(project => project.scope), ...(route === "artifacts" ? window.hrArtifacts?.owners() || [] : []), ...(isAggregateRoute(route) ? window.hrConversations?.projects() || [] : [])])].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const aggregate = isAggregateRoute(route);
  const projectNavigation = ["needs-you", "settings"].includes(route);
  const filterable = aggregate || projectNavigation || ["reviews","artifacts"].includes(route);
  const conversationCounts = aggregate ? owners.map(owner => window.hrConversations?.waiting(owner) || 0) : null;
  const signature = JSON.stringify([activeSavedGroup(), conversationCounts, owners, notebook.scope, route, workspaceSelectedScopes && [...workspaceSelectedScopes], groupProjects().map(p => [p.scope,groupNotes(p).filter(note => note.status === "pending").length])]);
  if (roster.dataset.signature === signature) return;
  roster.dataset.signature = signature;
  const buttons = owners.map(owner => {
    const button = aggregateElement("button", undefined, "workspace-link project-shortcut");
    button.append(aggregateElement("span", notebookName(owner), "project-name"));
    button.type = "button";
    button.title = owner;
    button.setAttribute("aria-label", notebookName(owner) + " — " + owner);
    const project = workspaceProjects.find(item => item.scope === owner);
    const count = (project ? groupNotes(project).filter(n => n.status === "pending").length : 0) + (aggregate ? window.hrConversations?.waiting(owner) || 0 : 0);
    if (project || count) button.append(aggregateElement("span", String(count), "nav-count"));
    if (!projectNavigation && (filterable ? workspaceSelectedScopes?.size === 1 && workspaceSelectedScopes.has(owner) : owner === notebook.scope)) button.setAttribute("aria-current", "page");
    button.addEventListener("click", () => {
      if (aggregate) scopePicker.commit([owner]);
      else if (route === "reviews") { workspaceSelectedScopes = new Set([owner]); renderProjectRoster(); reviews.render(); }
      else if (route === "artifacts") { workspaceSelectedScopes = new Set([owner]); renderProjectRoster(); window.hrArtifacts?.setScopes([owner]); }
      else if (projectNavigation) navigateWorkspace("inbox", [owner]);
      else notebook.switchScope(owner);
    });
    return button;
  });
  const all = aggregateElement("button", undefined, "workspace-link project-shortcut all-projects");
  all.append(aggregateElement("span", activeSavedGroup() ? "All associated projects" : "All projects", "project-name"));
  all.type = "button";
  all.append(aggregateElement("span", String(groupProjects().reduce((total,p) => total + groupNotes(p).filter(n => n.status === "pending").length, 0) + (aggregate ? window.hrConversations?.waiting() || 0 : 0)), "nav-count"));
  if (!projectNavigation && (workspaceSelectedScopes === null)) all.setAttribute("aria-current", "page");
  all.addEventListener("click", () => { if (route === "reviews") { workspaceSelectedScopes = null; renderProjectRoster(); reviews.render(); } else if (route === "artifacts") { workspaceSelectedScopes = null; renderProjectRoster(); window.hrArtifacts?.setScopes(null); } else if (projectNavigation) navigateWorkspace("inbox", null); else scopePicker.commit([], true); });
  if (filterable) roster.replaceChildren(all, ...buttons);
  else roster.replaceChildren(...buttons);
  document.getElementById("workspace-scope-path").textContent = workspaceSelectedScopes === null ? activeSavedGroup() ? "All associated projects" : "All projects" : [...workspaceSelectedScopes].map(notebookName).join(", ");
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

function renderWorkspace() {
  const activeRoute = route === "notes" ? "inbox" : route;
  for (const link of workspaceLinks) {
    if (link.dataset.route === activeRoute) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  const aggregate = isAggregateRoute(route);
  workspace.dataset.route = route;
  document.getElementById("workspace-title").textContent = "Inbox";
  const reportView = document.getElementById("workspace-report-view");
  (reportView.closest("[data-hr-control]") || reportView.closest("label")).hidden = !aggregate;
  reportView.value = inboxView;
  document.getElementById("workspace-capture").hidden = !aggregate;
  for (const id of ["workspace-note-group-tools", "workspace-assign-group"]) document.getElementById(id).hidden = !aggregate;
  document.getElementById("workspace-query").placeholder = "Search inbox or IDs…";
  for (const key of ["workspace", "notes", "reviews", "admission", "conversations", "artifacts", "settings"]) {
    document.getElementById(key + "-page").hidden = aggregate ? !["workspace", "conversations"].includes(key) : key !== (route === "needs-you" ? "admission" : route);
  }
  projectPicker.hidden = aggregate || ["reviews","artifacts","conversations","needs-you"].includes(route);
  if (!aggregate) scopePicker.close(false);
  document.getElementById("workspace-scope-filter").hidden = !aggregate;
  if (!workspaceLoaded && !workspaceLoading && (aggregate || route === "needs-you")) {
    void refreshAggregate();
  }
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
  window.hrConversations?.setVisible(aggregate);
  if (route === "settings") notebook.renderSettingsPreview(settingsSection);
  window.hrSettingsControls?.sync();
  window.hrRecordControls?.sync();
}

function applyAggregateRouteKind(target) {
  if (route === "artifacts" && isAggregateRoute(target) && workspaceSelectedScopes) {
    const known = new Set(workspaceProjects.map(project => project.scope));
    const valid = [...workspaceSelectedScopes].filter(owner => known.has(owner));
    workspaceSelectedScopes = valid.length ? new Set(valid) : null;
  }
  if (target === route && target !== "inbox") return;
  resetSavedGroup();
  if (!isAggregateRoute(target)) return;
  inboxView = defaultInboxView(target);
  const defaults = routeDefaults(target);
  for (const [key, value] of Object.entries(defaults)) document.getElementById("workspace-" + key).value = value;
  workspaceInspectorOpen = !preferences.startCollapsed && !window.hrConversations?.hasSelection();
  workspaceInspected = null;
}

function navigateWorkspace(target, scopes = undefined) {
  scopePicker.close(false);
  applyAggregateRouteKind(target);
  route = canonicalRoute(target);
  if (scopes !== undefined) workspaceSelectedScopes = scopes === null ? null : new Set(scopes);
  if (route === "notes") notebook.view = target === "owner-inbox" ? "inbox" : "notes";
  const url = new URL(location.href);
  url.searchParams.set("route", route);
  history.pushState(null, "", url);
  notebook.render();
  if (isAggregateRoute(target) && workspaceLoaded) {
    renderAggregateRecords();
    void refreshAggregate();
  }
  if (target === "reviews") void reviews.refresh();
  if (route === "needs-you") window.hrAdmission?.refresh();
  if (isAggregateRoute(target)) window.hrConversations?.refresh();
  if (target === "artifacts") window.hrArtifacts?.setScopes(workspaceSelectedScopes ? [...workspaceSelectedScopes] : null);
}

function syncSidebar() {
  const collapsed = workspace.classList.contains("sidebar-collapsed");
  const hideProjects = collapsed || projectsCollapsed;
  projectsToggle.hidden = collapsed;
  projectsToggle.setAttribute("aria-expanded", String(!projectsCollapsed));
  document.getElementById("notebook-project-list").hidden = hideProjects;
  document.getElementById("workspace-scope-filter").hidden = !isAggregateRoute(route);
  projectPicker.hidden = hideProjects || isAggregateRoute(route) || ["reviews","artifacts","conversations","needs-you"].includes(route);
  for (const toggle of document.querySelectorAll("[data-sidebar-toggle]")) {
    toggle.setAttribute("aria-expanded", String(!collapsed));
    toggle.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    toggle.title = collapsed ? "Expand sidebar" : "Collapse sidebar";
  }
}
projectsToggle.addEventListener("click", () => {
  scopePicker.close(false);
  projectsCollapsed = !projectsCollapsed;
  syncSidebar();
});
for (const toggle of document.querySelectorAll("[data-sidebar-toggle]")) {
  toggle.addEventListener("click", () => {
    scopePicker.close(false);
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
      workspaceInspectorOpen = !preferences.startCollapsed;
      if (workspaceLoaded) renderAggregateRecords();
      notebook.resetExpansion();
    }
    notebook.render();
  });
}
window.addEventListener("popstate", () => {
  scopePicker.close(false);
  const target = new URL(location.href).searchParams.get("route") || "needs-you";
  applyAggregateRouteKind(target);
  route = canonicalRoute(target);
  notebook.view = target === "owner-inbox" ? "inbox" : "notes";
  notebook.render();
  if ((isAggregateRoute(target)) && workspaceLoaded) void refreshAggregate();
  if (target === "reviews") void reviews.refresh();
  if (route === "needs-you") window.hrAdmission?.refresh();
  if (isAggregateRoute(target)) window.hrConversations?.refresh();
  if (target === "artifacts") window.hrArtifacts?.setScopes(workspaceSelectedScopes ? [...workspaceSelectedScopes] : null);
});

function aggregateScopeLabel(owner) {
  const name = notebookName(owner);
  return workspaceProjects.filter(project => notebookName(project.scope) === name).length > 1
    ? name + " — " + owner : name;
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
    return (!activeSavedGroup() || (record.kind === "notes" && matchesSavedGroup(record.owner, record.item)))
      && (inboxView !== "inbox" || record.kind === "reports")
      && (kind === "all" || kind === record.kind || (kind === "reports" && !!record.item.bugReport))
      && (status === "all" || status === state)
      && (!query || [record.item.id, record.owner, aggregateRecordLabel(record), record.item.text || "", ...(record.item.notes || []).map(note => note.text), project.groups?.find(group => group.id === record.item.groupId)?.name || ""].join(" ").toLowerCase().includes(query));
  });
}

function noteGroups(owner) {
  return workspaceProjects.find(project => project.scope === owner)?.groups || [];
}

function groupedNoteSections(records) {
  const query = document.getElementById("workspace-query").value.trim();
  const filtered = activeSavedGroup() || query || document.getElementById("workspace-status").value !== "all";
  const projects = groupProjects().filter(project => workspaceSelectedScopes === null || workspaceSelectedScopes.has(project.scope));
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

function configureRecordBand(section, band, key, searching, defaultOpen = searching) {
  const setExpanded = expanded => {
    section.classList.toggle("group-collapsed", !expanded);
    band.setAttribute("aria-expanded", String(expanded));
  };
  setExpanded(recordGroupExpansion.get(key) ?? defaultOpen);
  band.onclick = () => {
    const expanded = section.classList.contains("group-collapsed");
    recordGroupExpansion.set(key, expanded);
    setExpanded(expanded);
  };
}

function recordMenuActions(record) {
  const { item, owner, kind } = record;
  const feedback = document.getElementById("workspace-read-status");
  const copy = createCopyButton("reference", "Human Review note: " + item.id + "\nProject: " + owner, feedback);
  if (kind === "handoffs") return [{ label: "Copy content", run: () => createCopyButton("content", item.notes.map(note => note.text).join("\n\n"), feedback).click() }];
  const patch = async changes => {
    try {
      await request("PATCH", aggregateNotePath(record), { ...changes, expectedUpdatedAt: item.updatedAt });
      await refreshAggregate();
      feedback.textContent = "Record updated";
    } catch (error) { feedback.textContent = error.message; }
  };
  const done = item.status === "done";
  return [
    ...(kind === "notes" ? [{ label: "Edit note", run: () => openWorkspaceNote(record) }] : []),
    { label: "Priority", children: priorityMenuActions(item, priority => patch({ priority })) },
    ...(kind === "notes" ? [{ label: "Change group", run: () => openGroupDialog("assign", owner, null, [record]) }] : []),
    { label: done ? "Reopen" : item.bugReport ? "Mark fix available" : "Done", run: () => patch({ status: done ? "pending" : "done" }) },
    ...(kind === "notes" ? [{ label: "Send to agent", disabled: !canSendSingleRecord(record), run: () => openAggregateBatch("send", record) }] : []),
    { label: "Copy reference", run: () => copy.click() },
    { label: kind === "reports" ? "Delete report" : "Delete note", run: () => openWorkspaceDelete(record) },
  ];
}

function renderAggregateRecords() {
  const result = document.getElementById("workspace-results");
  const searching = activeSavedGroup() || Boolean(document.getElementById("workspace-query").value.trim());
  const all = groupProjects()
    .filter(project => workspaceSelectedScopes === null || workspaceSelectedScopes.has(project.scope))
    .flatMap(aggregateRecords);
  const kind = document.getElementById("workspace-kind").value;
  if (inboxKinds[inboxView] !== kind) inboxView = Object.hasOwn(inboxKinds, kind) ? kind : "all";
  document.getElementById("workspace-report-view").value = inboxView;
  const showConversations = !activeSavedGroup() && ["all", "conversations"].includes(kind);
  document.getElementById("conversation-list-pane").hidden = !showConversations;
  document.getElementById("inbox-record-section").hidden = kind === "conversations";
  window.hrConversations?.setInboxFilters({ query: document.getElementById("workspace-query").value,
    scopes: workspaceSelectedScopes, status: document.getElementById("workspace-status").value, visible: showConversations });
  const grouping = document.getElementById("workspace-group").value;
  const sort = document.getElementById("workspace-sort").value;
  document.getElementById("workspace-visible-sort").value = sort;
  all.sort((a, b) => sort === "title"
    ? aggregateRecordLabel(a).localeCompare(aggregateRecordLabel(b))
    : compareRecordTimes(a.item.createdAt, b.item.createdAt, sort));
  const byGroup = new Map();
  for (const record of all) {
    const group = grouping === "project" ? record.owner : grouping === "type" ? record.kind : grouping === "status" ? aggregateDisplayStatus(record) : "All records";
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(record);
  }
  const groups = grouping === "group" ? groupedNoteSections(all) : [...byGroup].map(([owner, records]) => ({ owner, records }));
  document.getElementById("workspace-note-grouping").value = document.getElementById("workspace-group").value;
  window.hrSettingsControls?.sync();
  if (grouping === "project") groups.sort((a, b) => a.owner.localeCompare(b.owner));
  if (grouping === "status") groups.sort((a,b) => ["pending","sent","done"].indexOf(a.owner)-["pending","sent","done"].indexOf(b.owner));
  const records = groups.flatMap(group => group.records);
  workspaceVisible = records;
  const inspected = records.find(record => aggregateKey(record) === workspaceInspected) || records[0];
  const displayedInspection = inspected && workspaceInspectorOpen ? aggregateKey(inspected) : null;
  workspaceInspected ??= inspected ? aggregateKey(inspected) : null;
  const active = document.activeElement;
  const sections = new Map([...result.querySelectorAll("section[data-group]")].map(section => [section.dataset.group, section]));
  const nextRows = new Map();
  const projects = new Map();
  const place = (parent, section) => {
    if (parent.moveBefore && section.isConnected) parent.moveBefore(section, null);
    else parent.append(section);
  };
  const sectionFor = (key, label, count, defaultOpen = searching) => {
    const section = sections.get(key) || aggregateElement("section");
    sections.delete(key);
    section.dataset.group = key;
    if (!section.firstChild) {
      const band = aggregateElement("button", undefined, "record-band");
      band.type = "button";
      section.append(band);
    }
    const band = section.firstChild;
    configureRecordBand(section, band, JSON.stringify([route, grouping, key, searching]), searching, defaultOpen);
    band.textContent = [label, String(count)].filter(Boolean).join(" · ");
    return section;
  };
  if (grouping === "group") {
    for (const group of groups) {
      if (projects.has(group.project)) continue;
      const key = JSON.stringify(["project", group.project]);
      const count = groups.filter(item => item.project === group.project).reduce((total, item) => total + item.records.length, 0);
      const section = sectionFor(key, aggregateScopeLabel(group.project), count, true);
      section.className = "workspace-project-group" + (section.classList.contains("group-collapsed") ? " group-collapsed" : "");

      projects.set(group.project, section);
      place(result, section);
    }
  }
  for (const group of groups) {
    const nested = grouping === "group" && Boolean(group.group);
    const label = grouping === "group" ? group.label
      : grouping === "project" ? aggregateScopeLabel(group.owner) : grouping === "status" ? ({pending:"Pending",sent:"Sent to agent",done:"Completed"}[group.owner]) : group.owner;
    const parent = projects.get(group.project);
    const section = parent && !nested ? parent : sectionFor(group.owner, label, group.records.length);
    if (nested) section.classList.add("note-group-section");
    if (nested) {
      let actions = section.querySelector(":scope > .note-group-actions");
      if (actions?.dataset.signature !== JSON.stringify(group.group)) {
        actions?.remove();
        actions = aggregateElement("div", undefined, "note-group-actions");
        actions.dataset.signature = JSON.stringify(group.group);
        for (const [action, title] of [["rename","Rename"],["remove","Remove group"]]) {
          const control = aggregateElement("button", title, "status");
          control.type = "button";
          control.addEventListener("click", () => openGroupDialog(action, group.project, group.group));
          actions.append(control);
        }
        section.append(actions);
      }
      bindRecordContextMenu(section.firstChild, () => [
        { label: "Rename", run: () => openGroupDialog("rename", group.project, group.group) },
        { label: "Remove group", run: () => openGroupDialog("remove", group.project, group.group) },
      ]);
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
      const flags = aggregateElement("span", undefined, "record-flags");
      const priority = record.kind !== "handoffs" && createPriorityBadge(record.item.priority);
      if (priority) flags.append(priority);
      flags.append(status);
      button.append(owner, subject, flags, end);
      button.addEventListener("click", () => {
        window.hrConversations?.close();
        workspaceInspected = aggregateKey(record);
        workspaceInspectorOpen = true;
        for (const row of result.querySelectorAll("[data-workspace-record]")) {
          row.setAttribute("aria-pressed", String(row === button));
        }
        inspector.render(record, workspaceInspectorOpen);
      });
      bindRecordContextMenu(button, () => recordMenuActions(record));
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
    if (section !== parent) place(parent || result, section);
  }
  for (const section of sections.values()) section.remove();
  for (const [key, previous] of workspaceRows) if (nextRows.get(key) !== previous) previous.row.remove();
  workspaceRows.clear();
  for (const [key, row] of nextRows) workspaceRows.set(key, row);
  result.querySelector(":scope > p")?.remove();
  if (active?.isConnected && result.contains(active) && document.activeElement !== active) active.focus({ preventScroll: true });
  if (!records.length && !groups.length) result.append(aggregateElement("p", "No matching records."));
  document.getElementById("workspace-record-count").textContent = String(records.length);
  inspector.render(inspected, workspaceInspectorOpen);
  renderAggregateSelection();
}

async function refreshAggregate() {
  if (workspaceLoading) return;
  workspaceLoading = true;
  const status = document.getElementById("workspace-read-status");
  const refresh = document.getElementById("workspace-refresh");
  refresh.disabled = true;
  status.textContent = "Loading workspace…";
  renderAggregateSelection();
  scopePicker.render();
  try {
    const result = await request("GET", "/api/notepad/workspace");
    workspaceProjects = result.projects;
    workspaceReviewGroups = result.savedReviewGroups || [];
    syncSavedGroups();
    if (activeSavedGroup()) {
      for (const [key, record] of workspaceSelection) if (!matchesSavedGroup(record.owner, record.item)) workspaceSelection.delete(key);
      if (workspaceLastRemoved && !matchesSavedGroup(workspaceLastRemoved.owner, workspaceLastRemoved.item)) workspaceLastRemoved = null;
    }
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
      const available = new Set(groupProjects().map(project => project.scope));
      workspaceSelectedScopes = new Set([...workspaceSelectedScopes].filter(owner => available.has(owner)));
    }
    workspaceLoaded = true;
    workspaceReadFailed = false;
      scopePicker.render();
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
    scopePicker.render();
  }
}

document.getElementById("workspace-refresh").addEventListener("click", () => { void refreshAggregate(); void window.hrConversations?.refresh(); });
savedGroupFilter.addEventListener("change", () => {
  scopePicker.close(false);
  updateGroupMembers();
  workspaceSelectedScopes = null;
  clearGroupSelection();
  scopePicker.render();
  renderProjectRoster();
  renderAggregateRecords();
});
document.getElementById("workspace-report-view").addEventListener("change", event => {
  inboxView = event.target.value;
  document.getElementById("workspace-kind").value = inboxKinds[inboxView];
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
  resetSavedGroup();
  workspaceSelectedScopes = view.scopes === null ? null : new Set(view.scopes);
  inboxView = Object.hasOwn(inboxKinds, view.kind) ? view.kind : "all";
  for (const key of ["query", "kind", "status", "group", "sort"]) document.getElementById("workspace-" + key).value = key === "kind" ? inboxKinds[inboxView] : view[key];
  scopePicker.render();
  renderProjectRoster();
  renderAggregateRecords();
  window.hrSettingsControls?.sync();
}

document.getElementById("workspace-reset").addEventListener("click", () =>
  applyWorkspaceView({ scopes: null, ...routeDefaults(route) }));
document.getElementById("workspace-restore-view").addEventListener("click", () => {
  const view = workspaceSavedViews.find(item => item.name === document.getElementById("workspace-saved-views").value);
  if (view) {
    navigateWorkspace("inbox");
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
  return project ? groupNotes(project).map(item => ({ owner, kind: "notes", item })) : [];
}

function renderProjectBulkSelection() {
  const select = document.getElementById("workspace-bulk-project");
  const check = document.getElementById("workspace-select-project");
  const current = select.value;
  const projects = groupProjects();
  const signature = JSON.stringify(projects.map(p => [p.scope, groupNotes(p).length]));
  if (select.dataset.signature !== signature) {
    select.replaceChildren(new Option("Choose project", ""), ...projects.map(project =>
      new Option(aggregateScopeLabel(project.scope) + " · " + groupNotes(project).length, project.scope)));
    select.dataset.signature = signature;
    select.value = projects.some(project => project.scope === current) ? current : "";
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
  select.disabled = blocked || !projects.length;
  const tools = select.closest(".project-bulk-tools");
  tools.hidden = !isAggregateRoute(route);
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
  selectionLedger.render(groups, visible);
  window.hrRecordControls?.sync();
}

function workspaceWholeOwner() {
  if (activeSavedGroup()) return null;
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
  workspaceNewOwner = !record && !owners.includes(notebook.scope) ? notebook.scope : null;
  renderScopeOptions(workspaceNoteOwner, workspaceNewOwner ? [...owners, workspaceNewOwner] : owners, true);
  if (workspaceNewOwner) {
    const option = [...workspaceNoteOwner.options].find(item => item.value === workspaceNewOwner);
    option.textContent += " (new notebook)";
  }
  workspaceNoteOwner.value = record?.owner || (route === "inbox" ? workspaceWholeOwner()?.scope || (!owners.length ? workspaceNewOwner : "") || "" : "");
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
  notebook.deleting = true;
  projectDeleteConfirm.disabled = projectDeleteCancel.disabled = true;
  try {
    await request("DELETE", "/api/notepad/scope?scope=" + encodeURIComponent(owner), { expected });
    if (local) notebook.removeProject(owner);
    for (const [key, record] of workspaceSelection) if (record.owner === owner) workspaceSelection.delete(key);
    if (workspaceLastRemoved?.owner === owner) workspaceLastRemoved = null;
    workspaceSelectedScopes = null;
    workspaceInspected = null;
    workspaceInspectorOpen = false;
    projectDeleteSnapshot = null;
    closeDialog(projectDeleteDialog);
    if (!local || workspaceLoaded) await refreshAggregate();
    document.getElementById("workspace-read-status").textContent = "Notebook deleted";
    void notebook.refresh();
  } catch (error) {
    document.getElementById("workspace-project-delete-message").textContent = error.message;
  } finally {
    notebook.deleting = false;
    projectDeleteConfirm.disabled = projectDeleteCancel.disabled = false;
    notebook.renderProjects();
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
    notebook.removeRecord(record);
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
  const projects = [...new Set([...workspaceProjects.map(project => project.scope), notebook.scope])];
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

const notebook = createNotebook({
  token, request, preferences, showDialog, closeDialog,
  onRender: renderWorkspace, onRoster: renderProjectRoster,
  onFocus(event) {
    if (["admission", "needs-you"].includes(event.route)) navigateWorkspace("needs-you");
    else if (event.route === "inbox") navigateWorkspace("inbox", event.scope ? [event.scope] : null);
    else if (route === "inbox" && workspaceLoaded && event.scope && workspaceProjects.some(project => project.scope === event.scope)) scopePicker.commit([event.scope]);
  },
  onDeleteProject: openProjectDelete, onDeleteRecord: openWorkspaceDelete,
});
const scopePicker = createScopePicker({
  model: {
    get projects() { return groupProjects(); },
    get allLabel() { return activeSavedGroup() ? "All associated projects" : "All projects"; },
    get scopes() { return workspaceSelectedScopes; },
    set scopes(value) { workspaceSelectedScopes = value; },
    get loaded() { return workspaceLoaded; },
    get loading() { return workspaceLoading; },
    get failed() { return workspaceReadFailed; },
  },
  aggregateElement, aggregateScopeLabel, notebookName,
  onCommit() { renderProjectRoster(); renderAggregateRecords(); },
  retry: refreshAggregate,
});
const reviews = createReviews({ getScopes: () => workspaceSelectedScopes,
  aggregateElement, notebookName, recordIdentifier, createCopyButton, compareRecordTimes,
  configureRecordBand, request, renderScopeOptions, showDialog, closeDialog });
const inspector = createInspector({
  getProjects: () => workspaceProjects, getGroups: noteGroups, request,
  handlers: {
    close() { workspaceInspectorOpen = false; },
    openOwner(record) {
    window.hrConversations?.close();
    notebook.switchScope(record.owner, "all", record.kind === "reports" ? "inbox" : "notes");
    const target = "inbox";
    navigateWorkspace(target);
    workspaceInspectorOpen = true;
    workspaceInspected = aggregateKey(record);
    applyWorkspaceView({ scopes: [record.owner], ...routeDefaults(target) });
    },
    openLinked(record) {
    window.hrConversations?.close();
    if (route !== "inbox") navigateWorkspace("inbox");
    workspaceInspectorOpen = true;
    workspaceInspected = aggregateKey(record);
    applyWorkspaceView({ scopes: [record.owner], query: "", kind: "all", status: "all", group: "project", sort: "oldest" });
    document.getElementById("workspace-inspector").querySelector("h2").setAttribute("tabindex", "-1");
    document.getElementById("workspace-inspector").querySelector("h2").focus();
    },
    group: record => openGroupDialog("assign", record.owner, null, [record]),
    edit: openWorkspaceNote, canSend: canSendSingleRecord,
    send: record => openAggregateBatch("send", record),
    remove: openWorkspaceDelete, report: openWorkspaceReport,
    refresh: refreshAggregate, inspect: record => { workspaceInspected = aggregateKey(record); },
  },
});
const selectionLedger = createSelectionLedger({
  aggregateScopeLabel, getProjects: () => workspaceProjects,
  isBusy: () => workspaceBusy, isBlocked: () => workspaceBusy || workspaceLoading || workspaceReadFailed,
  onRemove(record) {
    workspaceLastRemoved = record;
    workspaceSelection.delete(aggregateKey(record));
    renderAggregateSelection();
  },
  onResume: resumePreparedSend,
  async onCancel(owner, intent) {
        await request("POST", "/api/notepad/send/cancel?scope=" + encodeURIComponent(owner), { operationId: intent.operationId });
        for (const note of intent.notes) {
          const key = aggregateKey({ owner: owner, kind: "notes", item: note });
          workspaceUncertain.delete(key);
          workspaceSendOperations.delete(key);
        }
        await refreshAggregate();
  },
});
if (initialRoute === "owner-inbox") notebook.view = "inbox";
window.hrConversations?.init({ roster: renderProjectRoster, onShortcut() {
  if (!isAggregateRoute(route)) navigateWorkspace("inbox", null);
  applyWorkspaceView({ scopes: null, ...routeDefaults("inbox") });
}, onSelect() {
  workspaceInspectorOpen = false;
  inspector.render(null, false);
  for (const row of document.querySelectorAll("[data-workspace-record]")) row.setAttribute("aria-pressed", "false");
} });
window.hrArtifacts?.init({
  request, name: notebookName, scope: () => notebook.scope,
  owners: () => [...new Set([notebook.scope,...notebook.projects,...workspaceProjects.map(project=>project.scope)])],
  roster: renderProjectRoster, navigate: navigateWorkspace,
  setScopes: scopes => { workspaceSelectedScopes = scopes ? new Set(scopes) : null; renderProjectRoster(); },
});
if (route === "artifacts") window.hrArtifacts?.setScopes(workspaceSelectedScopes ? [...workspaceSelectedScopes] : null);


notebook.start();
if (route === "reviews") void reviews.refresh();
if (route === "needs-you") window.hrAdmission?.refresh();
