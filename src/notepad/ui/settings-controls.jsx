import React from "react";
import { createRoot } from "react-dom/client";
import { Switch } from "@/components/ui/switch";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { buttonVariants } from "@/components/ui/button";

const settings = document.getElementById("settings-page");
const controls = [];
const fieldKey = field => field.dataset.pref || field.name || field.id;

function SettingsControl({ id, labelId, ariaLabel, checked, disabled, value, items, update }) {
  if (!items) return <Switch id={id} nativeButton render={<button type="button" aria-labelledby={labelId} />}
    aria-labelledby={labelId} checked={checked} disabled={disabled} onCheckedChange={update}
    className="border-solid motion-reduce:transition-none" />;
  return <Select value={value} items={items} disabled={disabled} onValueChange={update}>
    <SelectTrigger id={id} type="button" aria-labelledby={ariaLabel ? undefined : labelId} aria-label={ariaLabel} className="w-full min-w-0 border-solid py-1.5 text-sm">
      <SelectValue />
    </SelectTrigger>
    <SelectContent align="start" alignItemWithTrigger={false} className="hr-settings-popup border border-solid border-border">
      {items.map(item => <SelectItem key={item.value} value={item.value} data-value={item.value}
        disabled={item.disabled} className="text-sm focus:bg-muted focus:text-foreground">{item.label}</SelectItem>)}
    </SelectContent>
  </Select>;
}

export function createControl(field) {
  const key = fieldKey(field);
  const id = "hr-settings-" + key;
  if (!key || field.dataset.hrSource !== undefined) return;
  const ariaLabel = field.getAttribute("aria-label") || undefined;
  const originalLabel = field.closest("label");
  if (!originalLabel && !ariaLabel) return;
  const label = originalLabel || document.createElement("label");
  if (!originalLabel) {
    label.textContent = ariaLabel;
    label.className = "sr-only";
  }
  const wrapper = document.createElement("div");
  wrapper.className = originalLabel?.className || "hr-settings-inline";
  wrapper.dataset.hrControl = key;
  if (label.id) wrapper.id = label.id;
  wrapper.hidden = label.hidden;
  label.hidden = false;
  label.className = originalLabel && label.textContent.trim() ? "" : "sr-only";
  label.id = id + "-label";
  label.htmlFor = id;
  const host = document.createElement("div");
  host.dataset.hrField = key;
  host.className = field.type === "checkbox" ? "hr-settings-switch" : "hr-settings-select";
  if (originalLabel) originalLabel.replaceWith(wrapper);
  else field.replaceWith(wrapper);
  wrapper.append(label, field, host);
  if (!originalLabel || !label.textContent.trim()) label.className = "sr-only";
  field.hidden = true;
  field.dataset.hrSource = "";
  const root = createRoot(host);
  let previous;
  function sync() {
    const items = field.tagName === "SELECT" ? Array.from(field.options, option => ({
      value: option.value, label: option.textContent, disabled: option.disabled,
    })) : undefined;
    const state = { checked: field.checked, disabled: field.disabled, value: field.value, items };
    const signature = JSON.stringify(state);
    if (signature === previous) return;
    previous = signature;
    root.render(<SettingsControl id={id} labelId={label.id} ariaLabel={ariaLabel} {...state} update={update} />);
  }
  function update(value) {
    if (field.disabled) return;
    if (field.type === "checkbox") field.checked = value;
    else field.value = value ?? "";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
    sync();
  }
  field.addEventListener("input", sync);
  field.addEventListener("change", sync);
  controls.push(sync);
  sync();
}

if (settings) {
  for (const field of settings.querySelectorAll('select, input[type="checkbox"]')) createControl(field);
  for (const button of settings.querySelectorAll("button.primary, button.status")) {
    const primary = button.classList.contains("primary");
    button.classList.remove("primary", "status");
    button.dataset.slot = "button";
    button.classList.add(...buttonVariants({ variant: primary ? "default" : "outline", size: "sm" }).split(/\s+/), "border-solid", "min-h-8");
    if (primary) button.classList.add("text-primary-foreground");
  }
  for (const field of settings.querySelectorAll('input:not([type="checkbox"]):not([type="hidden"]):not([data-hr-source]), textarea')) {
    if (field.id === "reviewer-model") continue;
    field.dataset.slot = field.tagName === "TEXTAREA" ? "textarea" : "input";
    field.classList.add("rounded-lg", "border", "border-solid", "border-border", "bg-card", "px-3", "py-2", "focus-visible:ring-2", "focus-visible:ring-ring");
  }
  window.hrSettingsControls = { sync: () => controls.forEach(sync => sync()) };
}
