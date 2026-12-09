import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CopyControls, SubmissionActions } from "./submission-controls.jsx";
import { createControl } from "./settings-controls.jsx";
import { SelectionCheckbox, ReviewGroupHeading, ReviewReceipts, ReviewSelectionToolbar } from "./review-group-controls.jsx";

const labels = { "awaiting-human": "Needs decision", queued: "Reviewing", revising: "Revision requested", published: "Approved", declined: "Declined", withdrawn: "Withdrawn", "saved-note": "Saved note" };
const kinds = { note: "Note", edit: "Edit", report: "Issue report", message: "Agent message", "existing-note": "Existing note" };
const variants = { "awaiting-human": "amber", queued: "blue", revising: "purple", published: "emerald", declined: "rose" };

const probability = value => Number.isFinite(value) && value >= 0 && value <= 1 ? Math.round(value * 100) + "%" : "—";

function ReviewProbabilities({ review }) {
  const checks = { ...review.checks, ...(review.policyCheck ? { policy: review.policyCheck } : {}) };
  return <table className="admission-probabilities">
    <caption>Model probabilities (— not asked)</caption>
    <thead><tr><th scope="col">Criterion</th><th scope="col">Supports</th><th scope="col">Opposes</th><th scope="col">Result</th></tr></thead>
    <tbody>{Object.entries(checks).map(([key, result]) =>
      <tr key={key} data-criterion={key}>
        <th scope="row">{key}</th>
        <td>{probability(review.judgments[key + "_yes"])}</td>
        <td>{probability(review.judgments[key + "_no"])}</td>
        <td><Badge variant={({ pass: "emerald", fail: "rose", unknown: "amber" })[result] || "outline"} data-result={result} className="border-solid">{result}</Badge></td>
      </tr>)}</tbody>
  </table>;
}

function Review({ review, failed, pending }) {
  const score = Math.round(review.confidence * 100) + "%";
  const verdict = { approve: "Recommend approval", reject: "Recommend decline", uncertain: "Needs confirmation" }[review.verdict];
  return <section className="admission-review">
    <p className="admission-verdict" data-verdict={review.verdict}>{failed ? "Review incomplete" : verdict + (review.verdict === "uncertain" && review.judgments ? "" : " · " + score + (review.judgments ? " decision score" : " confidence"))}</p>
    <p className="admission-review-summary">{review.summary}</p>
    {failed && pending && <p className="admission-kind">Select Reevaluate to retry now. Automatically retries when you save a different reviewer configuration.</p>}
    {!failed && review.judgments ? <ReviewProbabilities review={review} /> : review.checks && <ul className="admission-criteria">
      {Object.entries({ ...review.checks, ...(review.policyCheck ? { policy: review.policyCheck } : {}) }).map(([key, result]) =>
        <Badge key={key} render={<li />} variant={({ pass: "emerald", fail: "rose", unknown: "amber" })[result] || "outline"}
          data-result={result} className="border-solid">{key}: {result}</Badge>)}
    </ul>}
    {review.decisionModel && <p className="admission-kind">Model: {review.decisionModel.split(/[/\\]/).at(-1)}</p>}
    {review.provenance === "unverified" && <p className="admission-review-summary">Human confirmation required for user authorization.</p>}
  </section>;
}

function Identifiers({ item }) {
  const fields = [["Submission ID", item.id], ["Note ID", item.noteId], ["Source ID", item.sourceId], ["Handoff ID", item.handoffId],
    ["Thread ID", item.message?.threadId], ["Request ID", item.message?.requestId]];
  return <div>{fields.filter(([name, id]) => id && !(name === "Note ID" && id === item.id)).map(([name, id]) =>
    <small key={name} className="record-identifier">{name}: <code>{id}</code></small>)}</div>;
}

function SubmissionCard({ item, state, handlers }) {
  const key = JSON.stringify([item.id, item.revision, item.state]);
  const [open, setOpen] = useState(state.openSubmissions.has(key));
  const lines = item.text.trim().split("\n");
  const title = lines[0].replace(/^#{1,6}\s+/, "").trim();
  const body = (item.message?.title && item.message.title !== title ? lines : lines.slice(1)).join("\n").trim();
  const kind = kinds[item.kind || "note"] || item.kind;
  const content = <>
          <Identifiers item={item} />
          <CopyControls item={item} copyText={handlers.copyText(item)} />
          {body && <p className="admission-text">{body}</p>}
          {item.resourceWait && <p className="admission-review-summary" role="status">{item.resourceWait.reason} Retrying automatically when resources become available.</p>}
          {item.noteUnavailable && <p className="admission-review-summary">Original note is unavailable.</p>}
          {item.reviewSkipped && <p className="admission-review-summary">AI reviewer disabled — manual decision required.</p>}
          {item.review && <Review review={item.review} failed={item.reviewFailed || Boolean(item.review.failureCode)} pending={item.state === "awaiting-human"} />}
          {!widget && state.dispatches && <ReviewReceipts item={item} dispatches={state.dispatches} />}
  </>;
  return <Card className="admission-card mb-0 border-solid" data-expansion-key={key}>
    <Collapsible open={open} onOpenChange={next => {
      setOpen(next);
      if (next) state.openSubmissions.add(key); else state.openSubmissions.delete(key);
    }}>
      <div className="admission-card-summary-row">
      {!widget && state.selectedIds && !item.historyDeletedAt && <SelectionCheckbox data-review-select={item.id}
        label={"Select submission " + title + " #" + item.id.slice(0,8)} checked={state.selectedIds.has(item.id)}
        disabled={state.batchRunning} onChange={checked => handlers.select([item], checked)} />}
      <CollapsibleTrigger type="button" className="admission-card-summary w-full text-left">
        <span className="admission-card-header">
          <span className="admission-meta">
            <strong className="admission-project" title={item.scope}>{item.scope.split(/[\\/]/).filter(Boolean).at(-1) || item.scope}</strong>
            <Badge variant={item.resourceWait ? "amber" : variants[item.state] || "outline"} className="admission-state border-solid" data-state={item.state}>{item.resourceWait ? "Waiting for resources" : labels[item.state] || item.state.replaceAll("-", " ")}</Badge>
          </span>
          <span className="admission-title">{item.message?.title || title}</span>
          <span className="admission-card-footer">
            <small className="admission-kind">{kind} · Revision {item.revision}{item.reviewRound > 0 && " · Evaluation " + (item.reviewRound + 1)}</small>
            <small className="admission-timestamps">{[["Created", item.createdAt], ["Updated", item.updatedAt]].map(([label, value]) =>
              value && Number.isFinite(Date.parse(value)) && <time key={label} dateTime={value}>{label}: {new Date(value).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</time>)}</small>
          </span>
        </span>
        <span className="note-short-id admission-short-id" title={item.id}>#{item.id.slice(0, 8)}</span>
      </CollapsibleTrigger>
      </div>
      <CollapsibleContent keepMounted>
        <CardContent className="admission-card-content p-0">
          {item.state === "queued" ? content : <SubmissionActions item={item} state={state} handlers={handlers}
            sticky={!widget} identity={[item.scope.split(/[/\\]/).filter(Boolean).at(-1) || item.scope, labels[item.state], item.message?.title || title].join(" · ")}>{content}</SubmissionActions>}
        </CardContent>
      </CollapsibleContent>
    </Collapsible>
  </Card>;
}

const list = document.getElementById("admission-list");
const search = document.getElementById("admission-search");
const filter = document.getElementById("admission-filter");
const widget = document.body.hasAttribute("data-widget");
if (list && (widget || (search && filter))) {
  const root = createRoot(list);
  const toolbar = document.getElementById("admission-selection");
  const selectionRoot = toolbar ? createRoot(toolbar) : null;
  if (search) {
    const searchRoot = createRoot(search.parentElement);
    const initial = search.value;
    flushSync(() => searchRoot.render(<Input id="admission-search" type="search" defaultValue={initial}
      aria-label="Search submissions" placeholder="Search submissions or IDs…" className="border-solid text-sm" />));
  }
  for (const field of [filter, document.getElementById("admission-sort"), document.getElementById("admission-group"), document.getElementById("admission-review-group-filter"), document.getElementById("admission-project-filter")]) if (field) createControl(field);
  if (widget) {
    for (const id of ["widget-toggle", "widget-open", "widget-minimize"]) {
      const button = document.getElementById(id);
      button.dataset.slot = "button";
      button.classList.add(...buttonVariants({ variant: id === "widget-minimize" ? "ghost" : "outline", size: "sm" }).split(/\s+/), "border-solid");
    }
  }
  for (const button of document.querySelectorAll("#admission-pagination button")) {
    button.dataset.slot = "button";
    button.className = buttonVariants({ variant: "outline", size: "sm" }) + " border-solid";
  }
  window.hrSubmissionReview = {
    render(items, state, handlers) {
      if (selectionRoot) selectionRoot.render(state.selection ? <ReviewSelectionToolbar state={state} handlers={handlers} /> : null);
      const cards = items.flatMap((item, index) => {
        const heading = handlers.groupLabel(item);
        const reviewGroup = state.groupMode === "review" ? handlers.reviewGroupFor(item) : null;
        const groupId = state.groupMode === "review" ? reviewGroup?.id || "" : JSON.stringify([state.groupMode, heading]);
        const groupKey = row => state.groupMode === "review" ? handlers.reviewGroupFor(row)?.id || "" : handlers.groupLabel(row);
        const first = heading && (index === 0 || groupKey(items[index - 1]) !== groupKey(item));
        const collapsed = heading && state.selectedIds && state.collapsedGroups?.has(groupId);
        const card = collapsed ? null : <SubmissionCard key={JSON.stringify([item.id, item.revision, item.state])}
          item={item} state={state} handlers={handlers} />;
        const header = first ? state.selectedIds
          ? <ReviewGroupHeading key={"group:" + groupKey(item)} name={heading} group={reviewGroup}
              members={state.allMatches.filter(row => groupKey(row) === groupKey(item))} state={state} handlers={handlers} />
          : <h2 key={"group:" + heading} className="admission-group-heading">{heading}</h2> : null;
        return [header, card].filter(Boolean);
      });
      root.render(cards.length ? cards : <p className="empty">{widget ? "No submissions need your decision." : "No matching submissions."}</p>);
    },
  };
}
