import React from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Input, inputClasses } from "@/components/ui/input";
import { textareaClasses } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { buttonVariants } from "@/components/ui/button";
import { cardClasses } from "@/components/ui/card";
import { badgeVariants } from "@/components/ui/badge";
import { cn } from "cn";
import { createControl } from "./settings-controls.jsx";

const checks = new Map();
const scopes = ["notes-page", "workspace-page", "workspace-sidebar", "reviews-page", "review-open-form", "workspace-batch-form", "workspace-project-delete-form", "capture", "workspace-note-form", "workspace-report-form", "workspace-group-form", "workspace-delete-form"];

function classes(element, slot, value) {
  if (element.dataset.hrRecordUi && element.classList.contains("border-solid")) return;
  element.dataset.hrRecordUi = slot;
  element.dataset.slot = slot;
  element.className = cn(element.className, value);
}

function mountSearch(id) {
  const field = document.getElementById(id);
  if (!field) return;
  const host = document.createElement("span");
  host.className = "hr-record-search";
  field.replaceWith(host);
  flushSync(() => createRoot(host).render(<Input id={id} type="search" defaultValue={field.value}
    aria-label={field.getAttribute("aria-label")} aria-keyshortcuts={field.getAttribute("aria-keyshortcuts") || undefined} placeholder={field.placeholder}
    className="border-solid text-sm py-1.5 min-w-0" />));
}

function bindCheckbox(field) {
  const host = document.createElement("span");
  host.className = "hr-record-checkbox";
  if (field.classList.contains("note-choice")) host.classList.add("hr-note-choice");
  field.after(host);
  field.hidden = true;
  field.dataset.hrRecordSource = "";
  const root = createRoot(host);
  let previous;
  function sync() {
    const state = [field.checked, field.indeterminate, field.disabled];
    const signature = JSON.stringify(state);
    if (signature === previous) return;
    previous = signature;
    root.render(<Checkbox checked={state[0]} indeterminate={state[1]} disabled={state[2]}
      aria-label={field.getAttribute("aria-label") || field.closest("label")?.textContent.trim() || "Select record"}
      className="border-solid p-0"
      onCheckedChange={checked => {
        if (field.disabled) return;
        field.checked = checked;
        field.indeterminate = false;
        field.dispatchEvent(new Event("change", { bubbles: true }));
        sync();
      }} />);
  }
  field.addEventListener("change", sync);
  checks.set(field, { root, sync });
}

function enhance(container) {
  if (container.id === "artifact-register-form") {
    const owner = container.querySelector("#artifact-register-owner");
    if (owner) classes(owner, "select", cn(inputClasses, "border-solid text-sm"));
  }
  for (const card of container.querySelectorAll(".note-disclosure,.conversation-question,.conversation-option,.conversation-human-message,.artifact-tile")) {
    classes(card, "card", cn(cardClasses, "mb-0 border-solid"));
  }
  for (const field of container.querySelectorAll('input[type="search"],input[type="text"],input:not([type]),textarea')) {
    if (field.dataset.slot) continue;
    classes(field, field.tagName === "TEXTAREA" ? "textarea" : "input",
      cn(field.tagName === "TEXTAREA" ? textareaClasses : inputClasses, "border-solid text-sm"));
  }
  for (const button of container.querySelectorAll("button.status,button.primary,button.note-copy,button.workspace-record,button.detail-close,button.filter,button.notebook-view,button.workspace-link,button.project-list-heading,button.record-band,button.workspace-scope-only,#workspace-scope-summary,button.conversation-row,button.conversation-replacement,button.conversation-jump,button.conversation-attachment,button.conversation-image-preview,#artifacts-page button,#artifact-detail button,#artifact-download")) {
    if (button.dataset.slot && !button.dataset.hrRecordUi) continue;
    const variant = button.classList.contains("delete") ? "destructive" : button.classList.contains("primary") ? "default"
      : button.matches(".workspace-record,.detail-close,.filter,.notebook-view,.workspace-link,.project-list-heading,.record-band,.workspace-scope-only,#workspace-scope-summary,.conversation-row,.conversation-replacement,.conversation-jump,.conversation-image-preview,.conversation-attachment,.artifact-open-tile,.artifact-attachment,.artifact-tabs button,.artifact-tools button") ? "ghost" : "outline";
    classes(button, "button", cn(buttonVariants({ variant, size: button.matches(".note-copy,.detail-close") ? "xs" : "sm" }),
      "border-solid", button.matches(".workspace-record,.conversation-row,.conversation-attachment,.artifact-open-tile,.artifact-attachment,.conversation-image-preview") ? "min-w-0 h-auto whitespace-normal" : "min-h-7"));
  }
  for (const badge of container.querySelectorAll(".note-badge,.note-tag,.record-status,.nav-count,.conversation-question-state,.conversation-waiting,.conversation-new,.conversation-group-count")) {
    const variant = badge.matches(".priority-urgent") ? "rose" : badge.matches(".priority-high") ? "amber"
      : badge.matches(".priority-medium") ? "blue" : badge.matches(".priority-low") ? "emerald"
      : badge.matches(".badge-done,.done") ? "emerald" : badge.matches(".badge-delivery,.sent") ? "blue"
      : badge.matches(".badge-pending,.pending,.conversation-waiting") ? "amber" : "outline";
    classes(badge, "badge", cn(badgeVariants({ variant }), "border-solid"));
  }
}

function syncChecks() {
  for (const [field, entry] of checks) {
    if (!field.isConnected) { entry.root.unmount(); checks.delete(field); }
  }
  for (const field of document.querySelectorAll(".note-choice, [data-workspace-select], #notes-select-filtered, #workspace-select-filtered, #workspace-select-project, #artifact-archived")) {
    if (!checks.has(field)) bindCheckbox(field);
    checks.get(field).sync();
  }
}

function syncPage(id) {
  const container = document.getElementById(id);
  if (container) enhance(container);
  window.hrSettingsControls?.sync();
  if (id === "artifacts-page") syncChecks();
}

function sync() {
  for (const id of scopes) {
    const container = document.getElementById(id);
    if (container) enhance(container);
  }
  syncChecks();
}

if (document.getElementById("notes-page")) {
  mountSearch("workspace-query");
  mountSearch("notes-query");
  mountSearch("review-query");
  mountSearch("conversation-search");
  mountSearch("artifact-search");
  for (const id of ["workspace-status", "workspace-review-group-filter", "workspace-note-grouping", "workspace-report-view", "workspace-bulk-project", "workspace-visible-sort", "review-filter", "review-sort", "conversation-project", "conversation-agent", "artifact-owner"]) {
    const field = document.getElementById(id);
    if (field) createControl(field);
  }
  window.hrRecordControls = { sync, syncPage };
  syncPage("conversations-page");
  syncPage("artifacts-page");
  syncPage("artifact-detail");
  syncPage("artifact-register-form");
}
