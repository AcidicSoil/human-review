import { aggregateElement, aggregateKey, aggregateRecordLabel } from "./record-ui.js";

export function createSelectionLedger({ aggregateScopeLabel, getProjects, isBusy, isBlocked, onRemove, onResume, onCancel }) {
const openOwners = new Set();
function renderAggregateOwner(owner, records, visible) {
  const details = aggregateElement("details");
  details.dataset.workspaceOwner = owner;
  details.open = openOwners.has(owner);
  details.addEventListener("toggle", () => {
    if (details.open) openOwners.add(owner);
    else openOwners.delete(owner);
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
    remove.disabled = isBusy();
    remove.setAttribute("aria-label", "Remove " + aggregateRecordLabel(record) + " from selection");
    remove.addEventListener("click", () => {
      onRemove(record);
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
  for (const project of getProjects()) for (const intent of project.pendingSends || []) {
    const row = aggregateElement("div");
    const label = aggregateElement("span", "Prepared delivery · " + project.scope + " · " + intent.notes.length + " notes");
    const retry = aggregateElement("button", "Review and resume", "status");
    retry.type = "button";
    retry.disabled = isBlocked();
    retry.addEventListener("click", () => {
      if (!window.confirm("Send the saved snapshot of " + intent.notes.length + " notes to " + project.scope + "?")) return;
      void onResume(project.scope, intent);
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
        await onCancel(project.scope, intent);
      } catch (error) { document.getElementById("workspace-read-status").textContent = error.message; }
      finally { retry.disabled = cancel.disabled = false; }
    });
    row.append(label, retry, cancel, details);
    container.append(row);
  }
}


function render(groups, visible) {
  const ledger = document.getElementById("workspace-owner-ledger");
  for (const details of ledger.querySelectorAll("details[open]")) openOwners.add(details.dataset.workspaceOwner);
  ledger.replaceChildren(...[...groups].map(([owner, records]) => renderAggregateOwner(owner, records, visible)));
  renderPendingSends();
}
return { render };
}
