import { createHash, randomUUID } from "node:crypto";

const now = () => new Date().toISOString();
function string(value, label, max, optional = false) {
  if (optional && (value === undefined || value === "")) return "";
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new TypeError("Invalid " + label);
  return value.trim();
}
function identifier(value, label) {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value)) throw new TypeError("Invalid " + label);
  return value;
}
function array(value, label, limit) {
  if (!Array.isArray(value) || value.length > limit) throw new TypeError("Invalid " + label);
  return value;
}
function unique(values, label) {
  if (new Set(values).size !== values.length) throw new TypeError("Duplicate " + label);
  return values;
}
export function normalizeMessage(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new TypeError("Invalid message");
  const questions = array(body.questions ?? [], "questions", 8).map(q => {
    const kind = q.kind ?? "single";
    if (!["single", "multiple", "text"].includes(kind)) throw new TypeError("Invalid question kind");
    const options = array(q.options ?? [], "options", 8).map(o => ({
      id: identifier(o.id, "option ID"), label: string(o.label, "option label", 150),
      description: string(o.description, "option description", 1000, true),
      ...(o.artifactId ? { artifactId: identifier(o.artifactId, "artifact ID") } : {}),
    }));
    unique(options.map(o => o.id), "option ID");
    if (kind !== "text" && options.length < 2 || kind === "text" && options.length) throw new TypeError("Invalid question options");
    return { id: identifier(q.id, "question ID"), kind, prompt: string(q.prompt, "question", 1000),
      description: string(q.description, "question description", 2000, true), options,
      ...(q.replaces ? { replaces: { messageId: identifier(q.replaces.messageId, "replacement message"), questionId: identifier(q.replaces.questionId, "replacement question") } } : {}) };
  });
  unique(questions.map(q => q.id), "question ID");
  const attachments = unique(array(body.attachments ?? [], "attachments", 16).map(id => identifier(id, "artifact ID")), "attachment");
  const message = { requestId: identifier(body.requestId, "request ID"), agent: string(body.agent, "agent label", 80),
    title: string(body.title, "thread title", 180), text: string(body.text, "message text", 4000),
    threadId: body.threadId ? identifier(body.threadId, "thread ID") : null, questions, attachments };
  if (JSON.stringify(message).length > 30000) throw new TypeError("Message is too large; split independent requests");
  return message;
}
const fingerprint = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function messageArtifactIds(message) {
  return [...new Set([...message.attachments, ...message.questions.flatMap(q => q.options.map(o => o.artifactId).filter(Boolean))])];
}
export function messageReviewText(message) {
  return [message.title, message.text, ...message.questions.map(q => ["Question: " + q.prompt, q.description, q.replaces && "Replaces: " + q.replaces.messageId + "/" + q.replaces.questionId, ...q.options.map(o => o.label + (o.description ? ": " + o.description : ""))].filter(Boolean).join("\n"))].join("\n\n");
}
export function openQuestions(messages) {
  const superseded = new Set(messages.flatMap(m => m.message.questions.filter(q => q.replaces).map(q => q.replaces.messageId + "/" + q.replaces.questionId)));
  return messages.flatMap(m => m.message.questions.filter(q => !superseded.has(m.id + "/" + q.id) &&
    !(m.events || []).some(e => e.questionId === q.id && ["answer", "skip"].includes(e.action)))
    .map(q => ({ messageId: m.id, questionId: q.id, prompt: q.prompt })));
}
export function validateReplacement(message, messages) {
  const open = openQuestions(messages);
  const targets = message.questions.filter(q => q.replaces).map(q => q.replaces.messageId + "/" + q.replaces.questionId);
  unique(targets, "replacement");
  if (targets.some(target => !open.some(q => q.messageId + "/" + q.questionId === target))) throw new TypeError("Replacement must refer to an open question in this thread");
}
export class ConversationInbox {
  constructor(queue) { this.queue = queue; this.store = queue.store; }
  list(scope) {
    const groups = new Map();
    for (const item of this.queue.list()) {
      if (item.kind !== "message" || item.state !== "published" || (scope && item.scope !== scope)) continue;
      const id = item.message.threadId;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(item);
    }
    return [...groups].map(([id, messages]) => {
      const root = messages.find(m => m.id === id);
      messages.sort((a,b) => a.id === id ? -1 : b.id === id ? 1 : a.publishedAt.localeCompare(b.publishedAt) || a.id.localeCompare(b.id));
      const questions = openQuestions(messages);
      const unread = messages.filter(m => !(root.seen || []).includes(m.id)).length;
      const updatedAt = messages.flatMap(m => [m.publishedAt, ...(m.events || []).map(e => e.at)]).sort().at(-1);
      return { id, scope: root.scope, title: root.message.title, agent: root.message.agent, messages, openQuestions: questions, unread, updatedAt,
        group: questions.length ? "waiting" : unread ? "new" : "quiet" };
    }).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  }
  submit(scope, body) {
    this.store.list(scope);
    const message = normalizeMessage(body);
    const requestFingerprint = fingerprint(message);
    const previous = this.queue.list().find(m => m.kind === "message" && m.scope === scope && m.message.requestId === message.requestId);
    if (previous) {
      if (previous.requestFingerprint !== requestFingerprint) throw new TypeError("Request ID already used for a different message");
      return previous;
    }
    if (message.threadId) {
      const thread = this.list(scope).find(t => t.id === message.threadId);
      if (!thread || thread.agent !== message.agent) throw new TypeError("Unknown thread for this project and agent");
      if (thread.messages.length >= 1000) throw new TypeError("Thread message limit reached");
      validateReplacement(message, thread.messages);
    } else validateReplacement(message, []);
    const id = randomUUID();
    message.threadId ||= id;
    return this.queue.save({ id, kind: "message", scope, text: messageReviewText(message), message, requestFingerprint, revision: 1, state: "queued", createdAt: now(), updatedAt: now(), history: [] });
  }
  act(id, body) {
    const thread = this.list().find(t => t.id === id);
    if (!thread) throw new TypeError("Unknown thread");
    const root = thread.messages.find(m => m.id === id);
    if (body.action === "read") {
      const ids = array(body.messageIds, "read message IDs", 1000);
      if (ids.some(id => !thread.messages.some(m => m.id === id))) throw new TypeError("Unknown read message");
      const seen = [...new Set([...(root.seen || []), ...ids])];
      if (seen.length !== (root.seen || []).length) this.queue.save({ ...root, seen });
      return { ok: true };
    }
    const action = body.action;
    if (!["answer", "skip", "reask", "reply"].includes(action)) throw new TypeError("Unknown thread action");
    const operationId = identifier(body.operationId, "operation ID");
    const request = { action, messageId: body.messageId ?? null, questionId: body.questionId ?? null,
      choices: body.choices ?? [], note: body.note ?? "" };
    const previous = thread.messages.flatMap(m => m.events || []).find(e => e.operationId === operationId);
    if (previous) {
      if (JSON.stringify(previous.request) !== JSON.stringify(request)) throw new TypeError("Operation ID already used");
      return { event: previous, handoff: this.store.outbox(thread.scope).find(h => h.id === previous.handoffId) };
    }
    const item = action === "reply" ? root : thread.messages.find(m => m.id === body.messageId);
    if (!item) throw new TypeError("Unknown message");
    const question = action === "reply" ? null : item.message.questions.find(q => q.id === body.questionId);
    if (action !== "reply" && (!question || !thread.openQuestions.some(q => q.messageId === item.id && q.questionId === question.id))) throw new TypeError("Question is no longer open");
    const note = string(request.note, "reply", 4000, action !== "reply");
    const choices = unique(array(request.choices, "choices", 8), "choice");
    if (action === "answer") {
      if (choices.some(id => !question.options.some(o => o.id === id))) throw new TypeError("Invalid choice");
      if (question.kind === "single" && choices.length > 1 || question.kind === "text" && choices.length || !choices.length && !note) throw new TypeError("Answer requires a choice or written response");
    } else if (choices.length) throw new TypeError("Unexpected choices");
    const handoffId = randomUUID();
    const event = { operationId, action, questionId: question?.id, choices, note, request, handoffId, at: now() };
    const text = [action === "reask" ? "Re-ask this question in a new message; include replaces with the original messageId and questionId." : "Human inbox " + action,
      "Thread: " + thread.id, "Message: " + item.id, question && "Question: " + question.id + " — " + question.prompt,
      choices.length && "Choices: " + choices.map(id => id + " (" + question.options.find(o => o.id === id).label + ")").join(", "), note].filter(Boolean).join("\n\n");
    this.queue.items[item.id] = { ...item, events: [...(item.events || []), event] };
    try {
      const handoff = this.store.sendSnapshots(thread.scope, [{ id: handoffId, text, author: "user", createdAt: event.at }], { id: handoffId });
      return { event, handoff };
    } catch (error) { this.queue.items[item.id] = item; throw error; }
  }
}
