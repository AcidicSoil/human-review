import { randomUUID } from "node:crypto";
import { defaultReviewer, normalizeReviewer } from "./config.js";
import { ConversationInbox, validateReplacement, normalizeMessage, messageReviewText } from "../conversations.js";

export const defaults = {
  reviewer: defaultReviewer, reviewerVersion: 1, reviewerEnabled: true, unloadAfterTest: true, automatic: false, approveThreshold: 0.9, rejectThreshold: 0.95,
  policyVersion: 1, policy: "", theme: null, visibility: "pending", alwaysOnTop: true,
  notifications: true, badge: true, position: "bottom-right",
};
const criteria = ["intent", "unfinished", "actionable", "unique"];
const normalize = text => text.trim().replace(/\s+/g, " ").toLowerCase();
const now = () => new Date().toISOString();

// Legacy failure records predate explicit diagnostic codes and have no criteria.
function reviewFailed(review) {
  return Boolean(review?.failureCode || (review?.verdict === "uncertain" && review.confidence === 0 &&
    !review.checks && review.summary?.endsWith(" No automatic decision was made.")));
}

function requeueReview(item, actor) {
  const reviewRound = item.reviewRound ?? 0;
  return { ...item, state: "queued", reviewRound: reviewRound + 1, review: null, reviewSkipped: false, updatedAt: now(),
    history: [...item.history, { revision: item.revision, reviewRound, action: actor === "human" ? "reevaluate" : "retry-review",
      actor, at: now(), review: item.review ?? null, reviewSkipped: item.reviewSkipped ?? false,
      reviewer: item.reviewer ?? null, reviewerVersion: item.reviewerVersion ?? null, policyVersion: item.policyVersion ?? null }] };
}

export function routeVerdict(review, settings) {
  if (reviewFailed(review) || settings.reviewerEnabled === false || !settings.automatic) return "awaiting-human";
  if (review.verdict === "approve" && review.provenance !== "unverified" && review.confidence >= settings.approveThreshold &&
      criteria.every(key => review.checks?.[key] === "pass") && (!review.policyCheck || review.policyCheck === "pass")) return "approve";
  if (review.verdict === "reject" && review.confidence >= settings.rejectThreshold &&
      (criteria.some(key => review.checks?.[key] === "fail") || review.policyCheck === "fail")) return "decline";
  return "awaiting-human";
}

export class AdmissionQueue {
  constructor(store) { this.store = store; }
  get items() { return this.store.admission.items; }
  get settings() { return { ...defaults, ...this.store.admission.settings }; }
  list() { return Object.values(this.items); }

  publishedNote(item) {
    const found = item.state === "published" && item.noteId && this.store.findNote(item.noteId);
    return found ? { id: found.note.id, owner: found.owner, updatedAt: found.note.updatedAt, dispatchable: !found.inInbox && found.note.text === item.text } : null;
  }

  historyList() {
    return this.list().map(item => {
      const saved = item.state === "saved-note" && this.store.findNote(item.noteId);
      return { ...item, ...(saved ? { text: saved.note.text, scope: saved.owner } : {}),
        ...(item.state === "saved-note" ? { noteUnavailable: !saved } : {}), publishedNote: this.publishedNote(item), reviewFailed: reviewFailed(item.review) };
    });
  }

  historyAction(id, { revision, expectedState, expectedUpdatedAt, expectedNote, action, feedback = "" }) {
    const item = this.get(id, revision);
    if (item.state !== expectedState || item.updatedAt !== expectedUpdatedAt) throw new TypeError("Submission changed. Review it again.");
    if (action === "cancel-revision" && item.state === "revising") return this.save({
      ...item, state: "declined", revision: revision + 1, updatedAt: now(), history: [...item.history, { revision, action, actor: "human", at: now() }]
    });
    if (!["published", "declined", "withdrawn", "saved-note"].includes(item.state)) throw new TypeError("Only completed submissions have history actions.");
    if (action === "restore" && item.historyDeletedAt) return this.save({ ...item, historyDeletedAt: null, updatedAt: now(), history: [...item.history, { revision, action: "restore", actor: "human", at: now() }] });
    if (item.historyDeletedAt) throw new TypeError("Restore this history entry first.");
    if (!["delete", "reopen", "regenerate"].includes(action) || typeof feedback !== "string" || feedback.length > 4000) throw new TypeError("Invalid history action");
    const note = this.publishedNote(item);
    if (note ? !expectedNote || ["id", "owner", "updatedAt"].some(key => note[key] !== expectedNote[key]) : expectedNote != null) {
      throw new TypeError("Approved note changed. Confirm its current state.");
    }
    if (action === "delete") return this.deleteHistory(item, note);
    if (["withdrawn", "saved-note"].includes(item.state)) throw new TypeError("Withdrawn submissions and saved note references cannot be reopened or regenerated.");
    if (item.state === "published") {
      if (action !== "regenerate" || !note) throw new TypeError("Only published notes with an existing target can be regenerated.");
      return this.regeneratePublished(item, note, feedback);
    }
    if (action === "regenerate") {
      if (revision >= 4) throw new TypeError("Revision limit reached");
      return this.requestRevision(item, { ...item, state: "revising", feedback, updatedAt: now(),
        history: [...item.history, { revision, action, actor: "human", feedback, review: item.review, at: now() }] }, feedback);
    }
    return this.save({ ...item, state: "queued", revision: revision + 1, review: null, reviewSkipped: false, updatedAt: now(),
      history: [...item.history, { revision, action: "reopen", actor: "human", at: now() }] });
  }

  deleteHistory(item, note) {
    if (note && this.list().some(other => other.sourceId === note.id && ["queued", "awaiting-human", "revising"].includes(other.state))) {
      throw new TypeError("Resolve pending edits before deleting the approved note.");
    }
    const updated = { ...item, historyDeletedAt: now(), updatedAt: now(),
      history: [...item.history, { revision: item.revision, action: "delete", actor: "human", noteId: note?.id, at: now() }] };
    if (!note) return this.save(updated);
    this.items[item.id] = updated;
    try { this.store.remove(note.owner, note.id); }
    catch (error) { this.items[item.id] = item; throw error; }
    return updated;
  }

  regeneratePublished(item, note, feedback) {
    const existing = this.list().find(other => other.regeneratedFrom === item.id && ["queued", "awaiting-human", "revising"].includes(other.state));
    if (existing) {
      if (existing.sourceUpdatedAt !== note.updatedAt || existing.sourceScope !== note.owner) throw new TypeError("Approved note changed; cancel the outstanding revision first.");
      return existing;
    }
    if (this.list().some(other => other.sourceId === note.id && ["queued", "awaiting-human", "revising"].includes(other.state))) {
      throw new TypeError("An edit is already pending for this approved note.");
    }
    const source = this.store.findNote(note.id).note;
    const draft = { id: randomUUID(), kind: "edit", scope: note.owner, sourceScope: note.owner, sourceId: note.id,
      sourceUpdatedAt: note.updatedAt, regeneratedFrom: item.id, text: source.text, review: item.review,
      revision: 1, state: "revising", feedback, createdAt: now(), updatedAt: now(), history: [{ revision: 1, action: "regenerate", actor: "human", feedback, at: now() }] };
    return this.requestRevision(draft, draft, feedback, null);
  }

  save(item) {
    const previous = this.items[item.id];
    this.items[item.id] = item;
    try { this.store.save(); }
    catch (error) {
      if (previous) this.items[item.id] = previous;
      else delete this.items[item.id];
      throw error;
    }
    return item;
  }

  configure(patch) {
    const previous = this.store.admission.settings;
    const previousHistory = this.store.admission.policyHistory;
    const previousItems = this.store.admission.items;
    const next = { ...this.settings };
    const previousReviewerVersion = next.reviewerVersion;
    for (const key of ["automatic", "alwaysOnTop", "notifications", "badge", "unloadAfterTest"]) {
      if (!Object.hasOwn(patch, key)) continue;
      if (typeof patch[key] !== "boolean") throw new TypeError("Invalid " + key);
      next[key] = patch[key];
    }
    for (const key of ["approveThreshold", "rejectThreshold"]) {
      if (!Object.hasOwn(patch, key)) continue;
      if (!Number.isFinite(patch[key]) || patch[key] < 0.5 || patch[key] > 1) throw new TypeError("Invalid " + key);
      next[key] = patch[key];
    }
    for (const [key, values] of Object.entries({ visibility: ["always", "pending", "tray"], position: ["top-left", "top-right", "bottom-left", "bottom-right"] })) {
      if (!Object.hasOwn(patch, key)) continue;
      if (!values.includes(patch[key])) throw new TypeError("Invalid " + key);
      next[key] = patch[key];
    }
    if (Object.hasOwn(patch, "reviewer")) {
      const config = normalizeReviewer(patch.reviewer);
      if (JSON.stringify(config) !== JSON.stringify(next.reviewer)) {
        next.reviewer = config;
        next.reviewerVersion++;
        next.automatic = false;
      }
    }
    if (Object.hasOwn(patch, "reviewerEnabled")) {
      if (typeof patch.reviewerEnabled !== "boolean") throw new TypeError("Invalid reviewerEnabled");
      if (next.reviewerEnabled !== patch.reviewerEnabled) {
        next.reviewerEnabled = patch.reviewerEnabled;
        next.reviewerVersion++;
        next.automatic = false;
      }
    }
    if (!next.reviewerEnabled) next.automatic = false;
    if (Object.hasOwn(patch, "theme")) {
      if (!["light", "dark"].includes(patch.theme)) throw new TypeError("Invalid theme");
      next.theme = patch.theme;
    }
    if (Object.hasOwn(patch, "policy")) {
      if (typeof patch.policy !== "string" || patch.policy.length > 12000) throw new TypeError("Invalid policy");
      if (next.policy !== patch.policy) {
        this.store.admission.policyHistory = { ...previousHistory, [next.policyVersion]: next.policy };
        next.policyVersion++;
      }
      next.policy = patch.policy;
    }
    if (next.reviewerEnabled && next.reviewerVersion !== previousReviewerVersion) {
      const items = Object.assign(Object.create(null), previousItems);
      for (const item of this.list()) {
        if (item.state !== "awaiting-human" || item.historyDeletedAt || !(item.reviewSkipped || reviewFailed(item.review))) continue;
        items[item.id] = requeueReview(item, "system");
      }
      this.store.admission.items = items;
    }
    this.store.admission.settings = next;
    try { this.store.save(); } catch (error) {
      this.store.admission.settings = previous;
      this.store.admission.policyHistory = previousHistory;
      this.store.admission.items = previousItems;
      throw error;
    }
    return next;
  }

  prepareNote(scope, { text, attention = null, groupId = null }) {
    const notes = this.store.list(scope);
    if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new TypeError("Note text is empty or exceeds 4000 characters");
    this.store.validateGroup(scope, groupId);
    if (attention !== null && !["approval", "question", "decision"].includes(attention)) throw new TypeError("Invalid attention");
    const same = this.list().find(item => !item.historyDeletedAt && item.state !== "withdrawn" && item.scope === scope && !item.kind && normalize(item.text) === normalize(text));
    if (same) return same;
    const duplicate = [...notes, ...this.store.listReports(scope)].find(note => note.status === "pending" && normalize(note.text) === normalize(text));
    if (duplicate) return { state: "duplicate", noteId: duplicate.id };
    return { id: randomUUID(), scope, text: text.trim(), attention, groupId,
      revision: 1, state: "queued", createdAt: now(), updatedAt: now(), history: [] };
  }

  submit(scope, body) {
    const item = this.prepareNote(scope, body);
    return item.id && !Object.hasOwn(this.items, item.id) ? this.save(item) : item;
  }

  submitReport(scope, body) {
    const preview = this.store.previewReport(scope, body.noteId, body.destination, body);
    if (!preview) throw new TypeError("Unknown source note");
    if (preview.existing) return { state: "duplicate", noteId: preview.existing.id };
    const { destination, original, details } = preview;
    const text = original.text + "\nExpected: " + details.expected + "\nActual: " + details.actual + "\nSteps: " + details.steps;
    return this.submitOperation({ kind: "report", scope: destination, sourceScope: scope, sourceId: original.id,
      sourceUpdatedAt: original.updatedAt, details, text });
  }

  submitEdit(scope, id, text) {
    const original = [...this.store.list(scope), ...this.store.listReports(scope)].find(note => note.id === id);
    if (!original) throw new TypeError("Unknown note");
    if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new TypeError("Note text is empty or exceeds 4000 characters");
    if (original.text === text.trim()) return { state: "duplicate", noteId: id };
    return this.submitOperation({ kind: "edit", scope, sourceScope: scope, sourceId: id, sourceUpdatedAt: original.updatedAt, text: text.trim() });
  }

  submitOperation(operation) {
    const duplicate = this.list().find(item => !item.historyDeletedAt && item.kind === operation.kind && item.scope === operation.scope &&
      item.sourceId === operation.sourceId && item.sourceUpdatedAt === operation.sourceUpdatedAt && normalize(item.text) === normalize(operation.text));
    if (duplicate) return duplicate;
    return this.save({ ...operation, id: randomUUID(), revision: 1, state: "queued", createdAt: now(), updatedAt: now(), history: [] });
  }

  get(id, revision) {
    const item = this.items[id];
    if (!item) throw new TypeError("Unknown submission");
    if (item.revision !== revision) throw new TypeError("Submission revision changed");
    return item;
  }

  deferReview(id, revision) {
    const item = this.get(id, revision);
    if (item.state !== "queued") return item;
    return this.save({ ...item, review: null, reviewSkipped: true, state: "awaiting-human",
      updatedAt: now(), policyVersion: this.settings.policyVersion, reviewerVersion: this.settings.reviewerVersion, reviewer: null });
  }

  recordReview(id, revision, review) {
    if (!this.settings.reviewerEnabled) return this.deferReview(id, revision);
    const item = this.get(id, revision);
    if (item.state !== "queued") return item;
    if (!["approve", "reject", "uncertain"].includes(review.verdict) ||
        !Number.isFinite(review.confidence) || review.confidence < 0 || review.confidence > 1 ||
        typeof review.summary !== "string") throw new TypeError("Invalid reviewer verdict");
    const reviewed = this.save({ ...item, review, reviewSkipped: false, state: "awaiting-human", updatedAt: now(), policyVersion: this.settings.policyVersion, reviewerVersion: this.settings.reviewerVersion, reviewer: { ...this.settings.reviewer } });
    const decision = routeVerdict(review, this.settings);
    if (decision === "awaiting-human" || item.regeneratedFrom) return reviewed;
    try { return this.decide(id, revision, decision, "", "reviewer", item.reviewRound ?? 0); }
    catch (error) {
      return this.save({ ...reviewed, review: { ...review, verdict: "uncertain", summary: review.summary + "\nAutomatic decision blocked: " + error.message } });
    }
  }

  decide(id, revision, action, feedback = "", actor = "human", reviewRound = 0) {
    const item = this.get(id, revision);
    if (reviewRound !== (item.reviewRound ?? 0)) throw new TypeError("Submission review round changed. Refresh and review the current verdict.");
    if (item.historyDeletedAt) throw new TypeError("Submission history was deleted.");
    if ((action === "approve" && item.state === "published") || (action === "decline" && item.state === "declined")) return item;
    if (action === "regenerate" && item.state === "revising" && item.handoffId) return item;
    if (item.state !== "awaiting-human") throw new TypeError("Submission is not awaiting a decision");
    if (action === "reevaluate" && actor === "human") {
      if (!this.settings.reviewerEnabled) throw new TypeError("Enable the AI reviewer before reevaluating a submission.");
      return this.save(requeueReview(item, actor));
    }
    if (!["approve", "decline", "regenerate"].includes(action) || typeof feedback !== "string" || feedback.length > 4000) throw new TypeError("Invalid decision");
    if (action === "regenerate" && revision >= 4) throw new TypeError("Revision limit reached");
    const updated = { ...item, state: { approve: "published", decline: "declined", regenerate: "revising" }[action],
      feedback, updatedAt: now(), history: [...item.history, { revision, reviewRound, action, actor, feedback, review: item.review, reviewSkipped: item.reviewSkipped, policyVersion: item.policyVersion, reviewer: item.reviewer, reviewerVersion: item.reviewerVersion, at: now() }] };
    if (action === "regenerate") return this.requestRevision(item, updated, feedback);
    if (action !== "approve") return this.save(updated);
    if (item.kind === "message") {
      const thread = new ConversationInbox(this).list(item.scope).find(t => t.id === item.message.threadId);
      if (item.message.threadId !== id && !thread) throw new TypeError("Original thread is unavailable");
      if (thread?.messages.length >= 1000) throw new TypeError("Thread message limit reached");
      validateReplacement(item.message, thread?.messages || []);
      const existed = this.store.notebooks.has(item.scope);
      this.store.notebooks.add(item.scope);
      try { return this.save({ ...updated, publishedAt: now() }); }
      catch (error) { if (!existed) this.store.notebooks.delete(item.scope); throw error; }
    }
    if (item.kind) {
      const source = [...this.store.list(item.sourceScope), ...this.store.listReports(item.sourceScope)].find(note => note.id === item.sourceId);
      if (!source || source.updatedAt !== item.sourceUpdatedAt) throw new TypeError("Source note changed since review");
      updated.noteId = item.kind === "edit" ? source.id : id;
      this.items[id] = updated;
      try {
        if (item.kind === "edit") this.store.edit(item.scope, source.id, item.text);
        else {
          const report = this.store.reportIssue(item.sourceScope, source.id, item.scope, item.details, id, item.revision > 1 ? item.text : null);
          if (report.id !== id) {
            updated.noteId = report.id;
            this.save(updated);
          }
        }
      } catch (error) { this.items[id] = item; throw error; }
      return updated;
    }
    const duplicate = [...this.store.list(item.scope), ...this.store.listReports(item.scope)].find(note => note.status === "pending" && normalize(note.text) === normalize(item.text));
    if (duplicate) return this.save({ ...updated, noteId: duplicate.id });
    updated.noteId = id;
    // A previously valid local notebook group may have been deleted during review.
    updated.groupId = this.store.listGroups(item.scope).some(group => group.id === item.groupId) ? item.groupId : null;
    this.items[id] = updated;
    try { this.store.add(item.scope, item.text, "agent", item.attention, updated.groupId, id); }
    catch (error) { this.items[id] = item; throw error; }
    return updated;
  }

  requestRevision(item, updated, feedback, previous = item) {
    const revision = item.revision;
    const id = item.id;
    const origin = item.sourceScope || item.scope;
    const handoffId = randomUUID();
    updated.handoffId = handoffId;
    const text = [
      item.regeneratedFrom ? "Propose a revised version of the approved note. Do not change the note directly." : "Revise the proposed submission (not a published note).",
      "Submission: " + item.id + " · revision " + revision,
      "Reviewer feedback: " + (item.review?.summary || "No reviewer feedback."),
      "Human feedback: " + (feedback || "Revise using reviewer feedback."),
      "Original proposal:\n" + item.text,
      (item.kind === "message" ? "Resubmit with: human-review notes revise-message " + item.id + " " + revision + " <message.json>" : "Resubmit with: human-review notes revise " + item.id + " " + revision + ' "<revised text>"'),
      "Use the original project scope. Do not create a separate note.",
    ].join("\n\n");
    this.items[id] = updated;
    try {
      this.store.sendSnapshots(origin, [{ id: handoffId, text, author: "user", createdAt: now() }], { id: handoffId });
    } catch (error) {
      if (previous) this.items[id] = previous;
      else delete this.items[id];
      throw error;
    }
    return updated;
  }

  revise(id, revision, text, scope) {
    const item = this.get(id, revision);
    if (scope !== (item.sourceScope || item.scope)) throw new TypeError("Wrong submission scope");
    if (item.state !== "revising") throw new TypeError("Submission is not awaiting a revision");
    if (item.kind === "message") {
      const message = normalizeMessage(text);
      if (message.requestId !== item.message.requestId || message.agent !== item.message.agent ||
          (message.threadId && message.threadId !== item.message.threadId)) throw new TypeError("Message identity cannot change");
      message.threadId = item.message.threadId;
      const thread = new ConversationInbox(this).list(scope).find(t => t.id === message.threadId);
      validateReplacement(message, thread?.messages || []);
      return this.save({ ...item, message, text: messageReviewText(message), revision: revision + 1, state: "queued", review: null, reviewSkipped: false, updatedAt: now() });
    }
    if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new TypeError("Invalid revision");
    const source = item.sourceId ? [...this.store.list(item.sourceScope), ...this.store.listReports(item.sourceScope)].find(note => note.id === item.sourceId) : null;
    if (item.sourceId && !source) throw new TypeError("Source note no longer exists");
    if (item.regeneratedFrom && source?.updatedAt !== item.sourceUpdatedAt) throw new TypeError("Approved note changed since confirmation.");
    return this.save({ ...item, ...(source && !item.regeneratedFrom ? { sourceUpdatedAt: source.updatedAt } : {}), text: text.trim(),
      revision: revision + 1, state: "queued", review: null, reviewSkipped: false, updatedAt: now() });
  }

}
