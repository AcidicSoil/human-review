import React, { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";

export function CopyControls({ item, copyText }) {
  const [message, setMessage] = useState("");
  const [manual, setManual] = useState(null);
  const fallback = useRef(null);
  useEffect(() => {
    if (manual !== null) { fallback.current?.focus(); fallback.current?.select(); }
  }, [manual]);
  const values = [
    ["id", "ID", item.id, "Copy full submission ID", "Submission ID copied"],
    ["reference", "Ref", "Human Review submission: " + item.id + "\nProject: " + item.scope, "Copy project-scoped submission reference", "Submission reference copied"],
    ["content", "Content", copyText, "Copy full submission content", "Content copied"],
  ];
  async function copy(value, success) {
    try { await navigator.clipboard.writeText(value); setManual(null); setMessage(success); }
    catch {
      setMessage("Clipboard denied. Copy the selected text manually.");
      setManual(value);
      if (manual === value) { fallback.current?.focus(); fallback.current?.select(); }
    }
  }
  return <div className="note-identifiers">
    {values.map(([kind, name, value, title, success]) =>
      <Button key={kind} type="button" variant="outline" size="xs" className={"border-solid note-copy-" + kind}
        title={title} aria-label={title} onClick={() => copy(value, success)}>⧉ {name}</Button>)}
    <small className="admission-copy-status" role="status">{message}</small>
    {manual !== null && <Textarea ref={fallback} className="admission-copy-fallback" aria-label="Manual copy text" readOnly value={manual} />}
  </div>;
}

export function Feedback({ item, state, value, setValue }) {
  const [open, setOpen] = useState(state.openFeedback.has(item.id) || Boolean(value));
  return <Collapsible className="admission-feedback" open={open} onOpenChange={next => {
    setOpen(next);
    if (next) state.openFeedback.add(item.id); else state.openFeedback.delete(item.id);
  }}>
    <CollapsibleTrigger type="button" className="hr-feedback-trigger">Add revision feedback</CollapsibleTrigger>
    <CollapsibleContent keepMounted>
      <Textarea aria-label="Revision feedback" placeholder="Optional revision feedback" rows={2}
        className="min-h-16 border-solid text-sm" value={value} onChange={event => setValue(event.target.value)} />
    </CollapsibleContent>
  </Collapsible>;
}

export function SubmissionActions({ item, state, handlers, children, controls, sticky = false, identity }) {
  const [value, setValue] = useState(state.drafts.get(item.id) || "");
  const [working, setWorking] = useState(false);
  const pending = item.state === "awaiting-human";
  const actions = pending ? [["approve", "Approve"], ["decline", "Decline"], ["reevaluate", "Reevaluate"], ["regenerate", "Regenerate"]] : handlers.historyActions(item);
  const disabled = working || state.inFlight.has(item.id);
  function update(text) { state.drafts.set(item.id, text); setValue(text); }
  async function act(action) {
    if (!pending) { handlers.history(item, action, value); return; }
    setWorking(true);
    try { await handlers.decide(item, action, value); }
    finally { setWorking(false); }
  }
  const feedback = actions.some(([action]) => action === "regenerate") && <Feedback item={item} state={state} value={value} setValue={update} />;
  const buttons = <div className="admission-actions" role="group" aria-label={"Actions for submission " + item.id}>
      {actions.map(([action, title]) => <Button key={action} type="button" size="sm"
        variant={action === "approve" ? "default" : ["delete", "decline"].includes(action) ? "destructive" : "outline"}
        className="border-solid min-h-8" data-history-action={pending ? undefined : action}
        data-decision-action={pending ? action : undefined}
        title={action === "reevaluate" ? (state.reviewerEnabled ? "Run the AI reviewer again without changing the submission" : "Enable the AI reviewer first") : undefined}
        disabled={disabled || (action === "reevaluate" && !state.reviewerEnabled) || (action === "regenerate" && (pending || item.state === "declined") && item.revision >= 4)}
        onClick={() => act(action)}>{title}</Button>)}
      {sticky && item.publishedNote?.dispatchable && !item.historyDeletedAt && handlers.openDispatch &&
        <Button type="button" size="sm" variant="outline" disabled={disabled || state.batchRunning}
          onClick={() => handlers.openDispatch(item)}>Send to projects</Button>}
    </div>;
  if (!sticky) return <><div className="admission-card-content-actions">{buttons}{controls}{feedback}</div>{children}</>;
  return <>
    <div className="hr-sticky-actions admission-record-toolbar">
      <div className="hr-sticky-identity">
        <span title={identity}>{identity}</span>
        <small title={item.id}>#{item.id.slice(0, 8)}</small>
      </div>
      {buttons}
      {controls}
      {feedback}
    </div>
    {children}
  </>;
}
