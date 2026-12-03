import React, { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";

const titleOf = item => (item.message?.title || item.text.trim().split("\n")[0]).replace(/^#{1,6}\s+/, "");
const projectName = scope => scope.split(/[/\\]/).filter(Boolean).at(-1) || scope;
const actions = { approve: "Approve", decline: "Decline", reevaluate: "Reevaluate", regenerate: "Regenerate", dispatch: "Send to projects", group: "Group selected", manage: "Manage groups" };

export function SelectionCheckbox({ label, checked, mixed = false, onChange, ...props }) {
  return <label className="review-selection-check" title={label}>
    <input type="checkbox" aria-label={label} checked={checked}
      ref={node => { if (node) node.indeterminate = mixed; }}
      onChange={event => onChange(event.target.checked)} {...props} />
  </label>;
}

export function ReviewGroupHeading({ name, group, members, state, handlers }) {
  const selectable = members.filter(item => !item.historyDeletedAt);
  const count = selectable.filter(item => state.selectedIds.has(item.id)).length;
  const collapsed = state.groupMode === "review" && state.collapsedGroups.has(group?.id || "");
  return <div className="review-group-heading-row" data-review-group-heading={group?.id || undefined}>
    <SelectionCheckbox label={"Select " + selectable.length + " matching submissions in " + name}
      checked={selectable.length > 0 && count === selectable.length} mixed={count > 0 && count < selectable.length}
      disabled={!selectable.length || state.batchRunning} onChange={checked => handlers.select(selectable, checked)} />
    <h2 className="admission-group-heading">{name}</h2>
    <small>{count}/{selectable.length} selected</small>
    {state.groupMode === "review" && <Button type="button" size="xs" variant="ghost"
      aria-expanded={!collapsed} aria-label={(collapsed ? "Expand " : "Collapse ") + name}
      onClick={() => handlers.toggleGroup(group?.id || "")}>{collapsed ? "Expand" : "Collapse"}</Button>}
  </div>;
}

export function ReviewReceipts({ item, dispatches }) {
  const receipts = dispatches.flatMap(dispatch => dispatch.deliveries
    .filter(delivery => delivery.submissionIds.includes(item.id))
    .map(delivery => ({ ...delivery, createdAt: dispatch.createdAt })));
  if (!receipts.length) return null;
  return <section className="review-receipts" aria-label="Project deliveries">
    <strong>Project deliveries</strong>
    {receipts.map(receipt => <div key={receipt.handoffId} data-review-receipt={receipt.handoffId} className="review-receipt">
      <span title={receipt.destination}>{projectName(receipt.destination)}</span>
      <small>{receipt.status === "acknowledged" ? "Acknowledged" : receipt.status === "pending" ? "Awaiting agent" : "Receipt unavailable"}</small>
      <code title={receipt.handoffId}>#{receipt.handoffId.slice(0, 8)}</code>
    </div>)}
    <small>Receipt means delivered to the agent, not completed work.</small>
  </section>;
}

function DestinationPicker({ items, projects, routes, setRoutes, disabled }) {
  const [query, setQuery] = useState("");
  const visible = projects.filter(scope => scope.toLowerCase().includes(query.toLowerCase().trim()));
  function toggle(itemsToUpdate, scope, checked) {
    setRoutes(previous => {
      const next = { ...previous };
      for (const item of itemsToUpdate) {
        const values = new Set(next[item.id] || []);
        if (checked) values.add(scope); else values.delete(scope);
        next[item.id] = [...values];
      }
      return next;
    });
  }
  function projectChoice(scope, members) {
    const selected = members.filter(item => routes[item.id]?.includes(scope)).length;
    return <label key={scope} className="review-destination-choice">
      <input type="checkbox" data-destination={scope} checked={selected === members.length}
        ref={node => { if (node) node.indeterminate = selected > 0 && selected < members.length; }}
        disabled={disabled} onChange={event => toggle(members, scope, event.target.checked)} />
      <span title={scope}>{projectName(scope)} <small>{scope}</small></span>
    </label>;
  }
  const count = items.reduce((sum, item) => sum + (routes[item.id]?.length || 0), 0);
  return <>
    <p>Choose recipients for each approved note. Original notes stay in their projects.</p>
    <Input type="search" aria-label="Filter destination projects" placeholder="Filter projects…" value={query} onChange={event => setQuery(event.target.value)} />
    {items.length > 1 && <details className="review-destination-section">
      <summary>Set destinations for all selected notes</summary>
      <fieldset><legend>All selected notes</legend>{visible.map(scope => projectChoice(scope, items))}</fieldset>
    </details>}
    {items.map(item => <details open key={item.id} className="review-destination-section" data-dispatch-note={item.id}>
      <summary>{titleOf(item)} · {routes[item.id]?.length || 0} projects</summary>
      <fieldset><legend>{projectName(item.publishedNote.owner)} · #{item.id.slice(0, 8)}</legend>
        {visible.map(scope => projectChoice(scope, [item]))}
        {!visible.length && <small>No matching projects.</small>}
      </fieldset>
    </details>)}
    <p role="status">{count} note deliveries across {new Set(Object.values(routes).flat()).size} projects.</p>
  </>;
}

function GroupFields({ manage, groups, target, setTarget, name, setName, remove, setRemove }) {
  return <>
    <label>{manage ? "Review group" : "Assign to"}
      <select value={target} onChange={event => { setTarget(event.target.value); setRemove(false); }}>
        {!manage && <><option value="new">Create a new group</option><option value="none">Remove from groups</option></>}
        {manage && <option value="">Choose group</option>}
        {groups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
      </select>
    </label>
    {(target === "new" || (manage && target && !remove)) && <label htmlFor="review-group-name">Group name
      <Input id="review-group-name" value={name} maxLength={100} required onChange={event => setName(event.target.value)} />
    </label>}
    {manage && target && <label className="review-destination-choice"><input type="checkbox" checked={remove} onChange={event => setRemove(event.target.checked)} /> Remove this group; keep all submissions</label>}
  </>;
}

function BatchDialog({ intent, state, handlers, close }) {
  const { action, items } = intent;
  const [target, setTarget] = useState(action === "manage" ? "" : "new");
  const [name, setName] = useState("");
  const [remove, setRemove] = useState(false);
  const [routes, setRoutes] = useState({});
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const payload = useRef(null);
  const [deliveryLocked, setDeliveryLocked] = useState(false);
  const running = useRef(false);
  const groupAction = action === "group" || action === "manage";
  const needsName = target === "new" || (action === "manage" && target && !remove);
  const ready = action === "dispatch" ? items.length && items.every(item => routes[item.id]?.length)
    : groupAction ? Boolean(target && (!needsName || name.trim())) : items.length > 0;
  async function submit(event) {
    event.preventDefault();
    if (!ready || running.current) return;
    running.current = true;
    setWorking(true); setError("");
    try {
      if (action === "dispatch") {
        payload.current ||= { operationId: crypto.randomUUID(), selections: items.map(item => ({
          submissionId: item.id, revision: item.revision, expectedNote: item.publishedNote, destinations: routes[item.id],
        })) };
        setDeliveryLocked(true);
        await handlers.dispatch(payload.current);
      } else if (groupAction) {
        const kind = action === "manage" ? remove ? "remove" : "rename" : target === "new" ? "create" : target === "none" ? "ungroup" : "assign";
        await handlers.groupChange({ action: kind, name, groupId: target, submissionIds: items.map(item => item.id) });
      } else await handlers.batchDecision(action, items);
      close();
    } catch (failure) { setError(failure.message + (action === "dispatch" ? " Retry uses the same delivery ID." : "")); }
    finally { running.current = false; setWorking(false); }
  }
  return <Dialog open disablePointerDismissal onOpenChange={(open, details) => {
    if (!open) { if (running.current) details.cancel(); else close(); }
  }}>
    <DialogContent className="workspace-dialog hr-dialog-content review-batch-dialog" showCloseButton={false} aria-labelledby="review-batch-title">
      <form onSubmit={submit}>
        <h2 id="review-batch-title">{actions[action]}</h2>
        {groupAction ? <GroupFields manage={action === "manage"} groups={state.reviewGroups}
          target={target} setTarget={value => { setTarget(value); setName(state.reviewGroups.find(group => group.id === value)?.name || ""); }}
          name={name} setName={setName} remove={remove} setRemove={setRemove} />
          : action === "dispatch" ? <DestinationPicker items={items} projects={state.projects} routes={routes} setRoutes={setRoutes} disabled={working || deliveryLocked} />
          : <p>Apply {actions[action].toLowerCase()} to {items.length} selected submissions. Each decision is checked independently against its current revision and evaluation.</p>}
        {action !== "dispatch" && action !== "manage" && <ul className="review-batch-targets">
          {items.map(item => <li key={item.id}>{titleOf(item)} · {projectName(item.scope)} · #{item.id.slice(0, 8)}</li>)}
        </ul>}
        <p role="status">{error}</p>
        <div className="dialog-actions">
          <Button type="button" variant="outline" disabled={working} onClick={close}>Cancel</Button>
          <Button id="review-batch-confirm" type="submit" disabled={!ready || working} variant={action === "decline" || remove ? "destructive" : "default"}>
            {working ? "Working…" : deliveryLocked ? "Retry delivery" : groupAction ? "Save group" : actions[action]}
          </Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

export function ReviewSelectionToolbar({ state, handlers }) {
  const [localIntent, setLocalIntent] = useState(null);
  const items = state.selection;
  const pending = items.length > 0 && items.every(item => item.state === "awaiting-human" && !state.inFlight.has(item.id));
  const dispatchable = items.length > 0 && items.every(item => item.publishedNote?.dispatchable && !item.historyDeletedAt);
  const hidden = items.filter(item => !state.visibleIds.has(item.id)).length;
  const intent = state.directDispatch || localIntent;
  const open = action => setLocalIntent({ action, items: [...items] });
  const close = () => { setLocalIntent(null); if (state.directDispatch) handlers.closeDispatch(); };
  return <>
    <div className="review-selection-toolbar" aria-label="Review selection actions">
      <span role="status">{items.length} selected{hidden ? " · " + hidden + " outside current page" : ""}</span>
      <Button type="button" size="xs" variant="ghost" data-clear-selection disabled={!items.length || state.batchRunning} onClick={() => handlers.select(items, false)}>Clear</Button>
      <Button type="button" size="sm" variant="outline" data-review-batch="group" disabled={!items.length || state.batchRunning} onClick={() => open("group")}>Group selected</Button>
      <Button type="button" size="sm" variant="outline" data-review-batch="manage" disabled={!state.reviewGroups.length || state.batchRunning} onClick={() => open("manage")}>Manage groups</Button>
      {["approve", "decline", "reevaluate", "regenerate"].map(action => <Button type="button" size="sm" key={action} variant={action === "approve" ? "default" : "outline"}
        data-review-batch={action} disabled={!pending || state.batchRunning || (action === "reevaluate" && !state.reviewerEnabled) || (action === "regenerate" && items.some(item => item.revision >= 4))}
        onClick={() => open(action)}>{actions[action]}</Button>)}
      <Button type="button" size="sm" variant="outline" data-review-batch="dispatch" disabled={!dispatchable || state.batchRunning}
        title="Send approved, unchanged notes to selected projects" onClick={() => open("dispatch")}>Send to projects</Button>
    </div>
    {intent && <BatchDialog intent={intent} state={state} handlers={handlers} close={close} />}
  </>;
}
