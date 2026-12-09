export function createScopePicker({ model, aggregateElement, aggregateScopeLabel, notebookName, onCommit, retry }) {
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
const projectScopeById = id => document.getElementById(id);
function projectScopeButton(id, label, action, className = "status") {
  const button = aggregateElement("button", label, className);
  button.type = "button";
  button.id = id;
  button.addEventListener("click", action);
  return button;
}

function projectScopeRoster() {
  return model.projects.map(project => project.scope);
}
function projectScopeCommitted() {
  return new Set(model.scopes ?? projectScopeRoster());
}
function projectScopeLabel() {
  if (!model.loaded && model.loading) return "Loading projects…";
  if (!model.loaded && model.failed) return "Projects unavailable";
  const selected = projectScopeCommitted();
  if (model.scopes === null) return model.allLabel || "All projects";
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
  if (model.loading || model.failed) return;
  const known = new Set(projectScopeRoster());
  if ([...ids].some(id => !known.has(id))) return;
  const next = new Set(ids);
  model.scopes = all || (known.size > 0 && next.size === known.size) ? null : next;
  closeWorkspaceScope(false);
  updateAggregateScopeSummary();
  onCommit();
  if (!document.activeElement?.closest("#notebook-project-list")) projectScopeTrigger.focus();
}
function projectScopeSetPending(ids) {
  if (model.loading || model.failed) return;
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
  const disabled = model.loading || model.failed;
  const hidden = [...selected].filter(id => !matches.includes(id)).length;
  list.replaceChildren(...matches.map(owner => projectScopeRow(owner, selected, disabled)));
  if (!matches.length) list.append(aggregateElement("p", model.loading ? "Loading projects…" : model.failed ? "Project roster unavailable. Retry to continue." : "No matching projects. Clear search to see all projects.", "workspace-scope-empty"));
  list.scrollTop = scroll;
  const count = projectScopeById("workspace-scope-count");
  count.textContent = "Staged: " + selected.size + " of " + projectScopeRoster().length + " projects" + (hidden ? " · " + hidden + " hidden by search" : "") + (!selected.size ? " · No projects selected" : "");
  projectScopeById("workspace-scope-matches").textContent = matches.length + " matching projects";
  projectScopeById("workspace-all-scopes").disabled = disabled;
  projectScopeById("workspace-all-scopes").setAttribute("aria-pressed", String(model.scopes === null));
  if (projectScopeById("workspace-scope-clear")) projectScopeById("workspace-scope-clear").disabled = disabled;
  const apply = projectScopeById("workspace-scope-apply");
  if (apply) {
    apply.disabled = disabled;
    apply.textContent = "Apply " + selected.size + (selected.size === 1 ? " project" : " projects");
  }
  const warning = projectScopeById("workspace-scope-warning");
  warning.hidden = !disabled;
  warning.textContent = model.loading ? "Refreshing project roster. Your selection is retained." : "Could not load projects. Your selection is retained.";
  projectScopeById("workspace-scope-retry").hidden = !model.failed;
  if (focused && focused !== "workspace-scope-search" && projectScopeById(focused) && !projectScopeById(focused).disabled && projectScopePanel.contains(projectScopeById(focused))) projectScopeById(focused).focus();
  window.hrRecordControls?.sync();
  projectScopePosition();
}
function renderAggregateScopes() {
  updateAggregateScopeSummary();
  if (!projectScopeOpen) return;
  const signature = JSON.stringify(projectScopeRoster());
  if (signature !== projectScopeRosterSignature && !model.loading) {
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
  actions.append(projectScopeButton("workspace-all-scopes", model.allLabel || "All projects", () => projectScopeCommit(projectScopeRoster(), true)));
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
  const retryButton = projectScopeButton("workspace-scope-retry", "Retry project roster", () => void retry());
  const footer = aggregateElement("div", undefined, "workspace-scope-footer");
  const count = aggregateElement("div");
  count.id = "workspace-scope-count";
  count.setAttribute("role", "status");
  const endActions = aggregateElement("div", undefined, "workspace-scope-actions");
  endActions.append(projectScopeButton("workspace-scope-done", "Cancel", () => closeWorkspaceScope(true)), projectScopeButton("workspace-scope-apply", "Apply", () => projectScopeCommit(projectScopePending), "primary"));
  footer.append(count, endActions);
  projectScopePanel.replaceChildren(top, help, actions, search, warning, retryButton, roster, list, footer);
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


return { commit: projectScopeCommit, render: renderAggregateScopes, close: closeWorkspaceScope };
}
