import "./dialog-controls.jsx";
import "./settings-controls.jsx";
import "./submission-review.jsx";
import "./record-controls.jsx";
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { Combobox, ComboboxInput, ComboboxContent, ComboboxEmpty, ComboboxList, ComboboxItem } from "@/components/ui/combobox";

function ModelPicker({ field, items, value, update }) {
  const [query, setQuery] = useState("");
  const filtered = items.filter(item => item.toLowerCase().includes(query.toLowerCase()));
  return (
    <Combobox items={items} filteredItems={filtered} value={value || null} inputValue={value}
      disabled={field.disabled}
      onInputValueChange={(text, details) => {
        if (details.reason === "input-change") { setQuery(text); update(text); }
      }}
      onValueChange={(selected, details) => {
        if (details.reason === "item-press") { setQuery(""); update(selected || ""); }
      }}
      onOpenChange={(open, details) => {
        if (!open || details.reason !== "input-change") setQuery("");
        if (open) field.dispatchEvent(new Event("focus"));
      }}>
      <ComboboxInput id="reviewer-model-input" className="w-full" placeholder={field.placeholder}
        disabled={field.disabled} required={field.required} maxLength={200} autoComplete="off"
        aria-labelledby="reviewer-model-label" aria-describedby="reviewer-auth-hint"
        onFocus={() => field.dispatchEvent(new Event("focus"))}
        spellCheck={false} autoCapitalize="none" />
      <ComboboxContent className="hr-model-popup">
        <ComboboxEmpty>{items.length ? "No matching models. Enter a custom ID." : "Enter a model ID."}</ComboboxEmpty>
        <ComboboxList>{item => <ComboboxItem key={item} value={item}>{item}</ComboboxItem>}</ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

const field = document.getElementById("reviewer-model");
const mount = document.getElementById("reviewer-model-ui");
const options = document.getElementById("reviewer-profiles");
if (field && mount && options) {
  const root = createRoot(mount);
  const sync = () => root.render(<ModelPicker key={field.form.elements.provider.value + ":" + field.form.elements.baseUrl.value} field={field}
    value={field.value} items={Array.from(options.options, option => option.value)}
    update={value => {
      field.value = value;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      sync();
    }} />);
  field.type = "hidden";
  document.getElementById("reviewer-model-label").htmlFor = "reviewer-model-input";
  mount.hidden = false;
  window.hrModelPicker = { sync };
  sync();
}
