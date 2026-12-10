const priorityLabels = { low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };

export function createPriorityBadge(priority) {
  if (!Object.hasOwn(priorityLabels, priority)) return null;
  const badge = aggregateElement("span", priorityLabels[priority], "note-badge note-priority priority-" + priority);
  badge.setAttribute("aria-label", "Priority: " + priorityLabels[priority]);
  return badge;
}

export function createPriorityControl(note, id, save) {
  const field = aggregateElement("div", undefined, "note-priority-field");
  const label = aggregateElement("label", "Priority");
  label.htmlFor = id;
  const select = aggregateElement("select");
  select.id = id;
  select.append(new Option("None", ""), ...Object.entries(priorityLabels).map(([value, name]) => new Option(name, value)));
  select.value = note.priority || "";
  const status = aggregateElement("span");
  status.setAttribute("role", "status");
  field.append(label, select, status);
  select.addEventListener("change", async () => {
    select.disabled = true;
    try {
      await save(select.value || null);
      status.textContent = "Priority saved";
    } catch (error) {
      select.value = note.priority || "";
      status.textContent = error.message;
    } finally {
      select.disabled = false;
    }
  });
  return field;
}

export function notebookName(value) {
  return value.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || value;
}

export function renderScopeOptions(select, values, placeholder = false) {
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


export function showMarkdown(element, html, raw) {
  if (!html) {
    element.textContent = raw;
  } else if (typeof element.setHTML === "function") {
    element.setHTML(html);
  } else {
    // The API sanitizes this HTML with an allowlist before returning it.
    element.innerHTML = html;
  }
}

export function recordIdentifier(label, id) {
  const field = aggregateElement("small", label + ": ", "record-identifier");
  field.append(aggregateElement("code", id));
  return field;
}

export function noteCopyText(note) {
  const report = note.bugReport;
  return report
    ? [note.text, "", "Expected: " + report.expected, "Actual: " + report.actual, "Steps: " + report.steps].join("\n")
    : note.text;
}


export function previewTitle(note) {
  return note.text.trim().split(/\r?\n/, 1)[0].replace(/^#{1,6}\s+/, "");
}


export function aggregateElement(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}


export function compareRecordTimes(a, b, sort) {
  const first = Date.parse(a), second = Date.parse(b);
  if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : 0;
  if (!Number.isFinite(second)) return -1;
  return sort === "newest" ? second - first : first - second;
}


export function createCopyButton(kind, value, feedback = document.getElementById("message"), fallbackContainer = null) {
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


export function aggregateRecordLabel(record) {
  return record.kind === "handoffs"
    ? "Handoff · " + record.item.notes.length + " notes"
    : previewTitle(record.item);
}


export function aggregateDisplayStatus(record) {
  if (["done", "acknowledged"].includes(record.item.status)) return "done";
  return record.kind === "notes" && record.delivery ? "sent" : "pending";
}


export function aggregateKey(record) {
  return JSON.stringify([record.owner, record.kind, record.item.id]);
}


export function aggregateNotePath(record) {
  return "/api/notepad/" + encodeURIComponent(record.item.id) + "?scope=" + encodeURIComponent(record.owner);
}
