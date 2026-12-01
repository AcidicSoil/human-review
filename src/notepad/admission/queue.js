import { randomUUID } from "node:crypto";
import { defaultReviewer, normalizeReviewer } from "./config.js";
import { ConversationInbox, validateReplacement, normalizeMessage, messageReviewText } from "../conversations.js";

export const defaults = {
  reviewer: defaultReviewer, reviewerVersion: 1, reviewerEnabled: true, automatic: false, approveThreshold: 0.9, rejectThreshold: 0.95,
  policyVersion: 1, policy: "", theme: null, visibility: "pending", alwaysOnTop: true,
  notifications: true, badge: true, position: "bottom-right",
};
const criteria = ["intent", "unfinished", "actionable", "unique"];
const normalize = text => text.trim().replace(/\s+/g, " ").toLowerCase();
const now = () => new Date().toISOString();

export function routeVerdict(review, settings) {
  if (settings.reviewerEnabled === false || !settings.automatic) return "awaiting-human";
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
    const next = { ...this.settings };
    for (const key of ["automatic", "alwaysOnTop", "notifications", "badge"]) {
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
    this.store.admission.settings = next;
    try { this.store.save(); } catch (error) { this.store.admission.settings = previous; this.store.admission.policyHistory = previousHistory; throw error; }
    return next;
  }

  submit(scope, { text, attention = null, groupId = null }) {
    const notes = this.store.list(scope);
    if (typeof text !== "string" || !text.trim() || text.length > 4000) throw new TypeError("Note text is empty or exceeds 4000 characters");
    this.store.validateGroup(scope, groupId);
    if (attention !== null && !["approval", "question", "decision"].includes(attention)) throw new TypeError("Invalid attention");
    const same = this.list().find(item => item.scope === scope && !item.kind && normalize(item.text) === normalize(text));
    if (same) return same;
    const duplicate = [...notes, ...this.store.listReports(scope)].find(note => note.status === "pending" && normalize(note.text) === normalize(text));
    if (duplicate) return { state: "duplicate", noteId: duplicate.id };
    return this.save({ id: randomUUID(), scope, text: text.trim(), attention, groupId,
      revision: 1, state: "queued", createdAt: now(), updatedAt: now(), history: [] });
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
    const duplicate = this.list().find(item => item.kind === operation.kind && item.scope === operation.scope &&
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
    if (decision === "awaiting-human") return reviewed;
    try { return this.decide(id, revision, decision, "", "reviewer"); }
    catch (error) {
      return this.save({ ...reviewed, review: { ...review, verdict: "uncertain", summary: review.summary + "\nAutomatic decision blocked: " + error.message } });
    }
  }

  decide(id, revision, action, feedback = "", actor = "human") {
    const item = this.get(id, revision);
    if ((action === "approve" && item.state === "published") || (action === "decline" && item.state === "declined")) return item;
    if (action === "regenerate" && item.state === "revising" && item.handoffId) return item;
    if (item.state !== "awaiting-human") throw new TypeError("Submission is not awaiting a decision");
    if (!["approve", "decline", "regenerate"].includes(action) || typeof feedback !== "string" || feedback.length > 4000) throw new TypeError("Invalid decision");
    if (action === "regenerate" && revision >= 4) throw new TypeError("Revision limit reached");
    const updated = { ...item, state: { approve: "published", decline: "declined", regenerate: "revising" }[action],
      feedback, updatedAt: now(), history: [...item.history, { revision, action, actor, feedback, review: item.review, reviewSkipped: item.reviewSkipped, policyVersion: item.policyVersion, reviewer: item.reviewer, reviewerVersion: item.reviewerVersion, at: now() }] };
    if (action === "regenerate") {
      const origin = item.sourceScope || item.scope;
      const handoffId = randomUUID();
      updated.handoffId = handoffId;
      const text = [
        "Revise the proposed submission (not a published note).",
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
      } catch (error) { this.items[id] = item; throw error; }
      return updated;
    }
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
    this.items[id] = updated;
    try { this.store.add(item.scope, item.text, "agent", item.attention, item.groupId, id); }
    catch (error) { this.items[id] = item; throw error; }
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
    return this.save({ ...item, ...(source ? { sourceUpdatedAt: source.updatedAt } : {}), text: text.trim(),
      revision: revision + 1, state: "queued", review: null, reviewSkipped: false, updatedAt: now() });
  }

}
