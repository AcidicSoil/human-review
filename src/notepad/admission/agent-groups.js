import { createHash, randomUUID } from "node:crypto";
import { planReviewGroups, changeReviewGroups, reviewGroups } from "./review-groups.js";

const pending = item => item && !item.historyDeletedAt && ["queued", "awaiting-human"].includes(item.state);
const validOperation = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

function assertAgentMembership(queue, ids) {
  if (reviewGroups(queue.store).some(group => group.createdBy !== "agent" && group.submissionIds.some(id => ids.includes(id))))
    throw new TypeError("Human-managed Review group membership cannot be changed by agents.");
}

function assertAssignable(queue, ids) {
  if (!Array.isArray(ids) || !ids.every(id => pending(queue.items[id]))) throw new TypeError("Select unpublished, pending submissions.");
  assertAgentMembership(queue, ids);
}

function existingRecord(queue, id) {
  const item = queue.items[id];
  if (pending(item) || (item?.state === "revising" && !item.historyDeletedAt)) return item;
  if (item && (item.historyDeletedAt || !["published", "saved-note"].includes(item.state))) throw new TypeError("Unknown existing note or pending submission: " + id);
  const noteId = item?.noteId || id;
  const found = queue.store.findNote(noteId);
  if (!found || found.inInbox) throw new TypeError("Unknown existing note or pending submission: " + id);
  const linked = queue.list().filter(row => !row.historyDeletedAt && row.noteId === noteId && ["published", "saved-note"].includes(row.state));
  const existing = linked.find(row => row.id === id) || linked.find(row => row.kind !== "edit") || linked[0];
  if (existing) return existing;
  const { note, owner } = found;
  return { id: randomUUID(), noteId, scope: owner, kind: "existing-note", state: "saved-note", text: note.text,
    revision: 1, createdAt: note.createdAt, updatedAt: note.updatedAt, history: [] };
}

export function changeAgentReviewGroup(queue, body) {
  const { action, groupId, submissionIds } = body;
  if (action !== "create" && action !== "ungroup" && queue.store.admission.reviewGroups[groupId]?.createdBy !== "agent")
    throw new TypeError("Select an agent-created Review group.");
  if (!["create", "assign", "ungroup"].includes(action)) return changeReviewGroups(queue, { ...body, createdBy: "agent" });
  if (!Array.isArray(submissionIds) || !submissionIds.length || submissionIds.length > 100 || new Set(submissionIds).size !== submissionIds.length ||
      submissionIds.some(id => typeof id !== "string" || !id)) throw new TypeError("Select 1–100 distinct existing note or submission IDs.");
  const items = submissionIds.map(id => existingRecord(queue, id));
  if (action === "ungroup" && items.some(item => !Object.hasOwn(queue.items, item.id))) throw new TypeError("Select existing grouped records.");
  const ids = items.map(item => item.id);
  assertAgentMembership(queue, ids);
  const { store } = queue;
  const previous = store.admission.items;
  // Existing notes without admission history are references, never approvals.
  store.admission.items = Object.assign(Object.create(null), previous, Object.fromEntries(items.map(item => [item.id, item])));
  try { return changeReviewGroups(queue, { ...body, submissionIds: ids, createdBy: "agent" }); }
  catch (error) { store.admission.items = previous; throw error; }
}

export function submitAgentGroup(queue, { operationId, name, scopes, text }) {
  const { store } = queue;
  if (!validOperation(operationId)) throw new TypeError("A UUID operation ID is required.");
  if (!Array.isArray(scopes) || !scopes.length || scopes.length > 100 || new Set(scopes).size !== scopes.length ||
      scopes.some(scope => typeof scope !== "string" || !scope)) throw new TypeError("Select 1–100 distinct project scopes.");
  if (typeof name !== "string" || typeof text !== "string") throw new TypeError("Group name and note text are required.");
  const owners = scopes.toSorted();
  const fingerprint = createHash("sha256").update(JSON.stringify([name.trim(), owners, text.trim()])).digest("hex");
  const previous = store.admission.groupSubmissions;
  if (Object.hasOwn(previous, operationId)) {
    if (previous[operationId].fingerprint !== fingerprint) throw new TypeError("Operation ID already used for a different group submission.");
    return previous[operationId].receipt;
  }
  if (owners.some(scope => !store.notebooks.has(scope))) throw new TypeError("Unknown destination project.");
  const items = owners.map(scope => queue.prepareNote(scope, { text }));
  if (items.some(item => !pending(item) || item.text !== text.trim())) throw new TypeError("A project already has a non-pending or different matching note.");
  assertAssignable(queue, items.filter(item => Object.hasOwn(queue.items, item.id)).map(item => item.id));
  const oldItems = store.admission.items;
  const oldGroups = store.admission.reviewGroups;
  store.admission.items = Object.assign(Object.create(null), oldItems, Object.fromEntries(items.map(item => [item.id, item])));
  try {
    const { groups, group } = planReviewGroups(queue, { action: "create", name, submissionIds: items.map(item => item.id), createdBy: "agent" });
    const receipt = { operationId, groupId: group.id, submissions: items.map(({ id, scope }) => ({ id, scope })) };
    store.admission.reviewGroups = groups;
    store.admission.groupSubmissions = { ...previous, [operationId]: { fingerprint, receipt, createdIds: items.filter(item => !Object.hasOwn(oldItems, item.id)).map(item => item.id) } };
    store.save();
    return receipt;
  } catch (error) {
    store.admission.items = oldItems;
    store.admission.reviewGroups = oldGroups;
    store.admission.groupSubmissions = previous;
    throw error;
  }
}

export function withdrawAgentSubmission(queue, { operationId, submissionId, scope, revision }) {
  const operation = queue.store.admission.groupSubmissions[operationId];
  if (!validOperation(operationId) || !operation?.createdIds?.includes(submissionId)) throw new TypeError("Submission was not created by this group operation.");
  const item = queue.get(submissionId, revision);
  if (item.scope !== scope) throw new TypeError("Submission belongs to a different project.");
  if (item.state === "withdrawn") return item;
  assertAssignable(queue, [submissionId]);
  const at = new Date().toISOString();
  return queue.save({ ...item, state: "withdrawn", updatedAt: at,
    history: [...item.history, { revision, action: "withdraw", actor: "agent", at }] });
}
