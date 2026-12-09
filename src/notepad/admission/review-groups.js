import { randomUUID, createHash } from "node:crypto";

const maxSelection = 100;
const now = () => new Date().toISOString();
const uniqueIds = values => Array.isArray(values) && values.length > 0 && values.length <= maxSelection &&
  values.every(value => typeof value === "string" && value.length > 0) && new Set(values).size === values.length;

export function reviewGroups(store) {
  return Object.values(store.admission.reviewGroups);
}

// Project the shared groups onto existing saved notes, never pending proposals.
export function savedReviewGroups(store, scopes) {
  const owners = new Map(scopes.flatMap(owner => store.list(owner).map(note => [note.id, owner])));
  return reviewGroups(store).flatMap(({ id, name, submissionIds }) => {
    const noteIds = new Set();
    for (const submissionId of submissionIds) {
      const item = store.admission.items[submissionId];
      if (item && !item.historyDeletedAt && ["published", "saved-note"].includes(item.state) && owners.has(item.noteId)) noteIds.add(item.noteId);
    }
    return noteIds.size ? [{ id, name, members: [...noteIds].map(noteId => ({ owner: owners.get(noteId), noteId })) }] : [];
  });
}

export function planReviewGroups(queue, { action, name, groupId, submissionIds, createdBy }) {
  const { store } = queue;
  const previous = store.admission.reviewGroups;
  const groups = { ...previous };
  const existing = Object.hasOwn(groups, groupId) ? groups[groupId] : null;
  if (!["create", "assign", "ungroup", "rename", "remove"].includes(action)) throw new TypeError("Invalid review group action.");
  if (["assign", "rename", "remove"].includes(action) && !existing) throw new TypeError("Unknown review group.");
  if (["create", "rename"].includes(action)) {
    if (typeof name !== "string" || !name.trim() || name.trim().length > 100) throw new TypeError("Enter a group name of 1–100 characters.");
    name = name.trim();
    if (name.toLowerCase() === "ungrouped") throw new TypeError("Ungrouped is reserved for submissions without a group.");
    if (Object.values(groups).some(group => group.id !== existing?.id && group.name.toLowerCase() === name.toLowerCase()))
      throw new TypeError("A review group with that name already exists.");
  }
  if (["create", "assign", "ungroup"].includes(action)) {
    if (!uniqueIds(submissionIds) || submissionIds.some(id => !Object.hasOwn(queue.items, id) || queue.items[id].historyDeletedAt))
      throw new TypeError("Select 1–100 existing submissions.");
    const ids = new Set(submissionIds);
    for (const group of Object.values(groups)) groups[group.id] = { ...group, submissionIds: group.submissionIds.filter(id => !ids.has(id)) };
  }
  let group = null;
  if (action === "create") {
    group = { id: randomUUID(), name, submissionIds, createdAt: now(), ...(createdBy === "agent" ? { createdBy } : {}) };
    groups[group.id] = group;
  } else if (action === "assign") {
    group = { ...groups[groupId], submissionIds: [...groups[groupId].submissionIds, ...submissionIds] };
    groups[groupId] = group;
  } else if (action === "rename") {
    group = { ...existing, name };
    groups[groupId] = group;
  } else if (action === "remove") delete groups[groupId];
  return { groups, group };
}

export function changeReviewGroups(queue, body) {
  const { store } = queue;
  const previous = store.admission.reviewGroups;
  const { groups, group } = planReviewGroups(queue, body);
  store.admission.reviewGroups = groups;
  try { store.save(); } catch (error) { store.admission.reviewGroups = previous; throw error; }
  return group;
}

function normalizedSelections(selections) {
  if (!Array.isArray(selections) || !uniqueIds(selections.map(row => row?.submissionId))) throw new TypeError("Select 1–100 distinct submissions.");
  let count = 0;
  const rows = selections.map(({ submissionId, revision, expectedNote, destinations }) => {
    if (!Number.isSafeInteger(revision) || !expectedNote || !["id", "owner", "updatedAt"].every(key => typeof expectedNote[key] === "string") || !uniqueIds(destinations))
      throw new TypeError("Every approved note requires its current version and at least one destination.");
    count += destinations.length;
    return { submissionId, revision, expectedNote: { id: expectedNote.id, owner: expectedNote.owner, updatedAt: expectedNote.updatedAt }, destinations: [...destinations].sort() };
  });
  if (count > 1000) throw new RangeError("Select at most 1000 note deliveries per dispatch.");
  return rows.sort((a, b) => a.submissionId.localeCompare(b.submissionId));
}

function resolveNote(queue, row) {
  const item = queue.get(row.submissionId, row.revision);
  const current = queue.publishedNote(item);
  const found = current && queue.store.findNote(current.id);
  if (item.state !== "published" || item.historyDeletedAt || !found || found.inInbox ||
      ["id", "owner", "updatedAt"].some(key => current[key] !== row.expectedNote[key]) || found.note.text !== item.text)
    throw new TypeError("Approved note changed or is unavailable. Review its current content before dispatch.");
  return { ...found.note, sourceScope: current.owner, sourceUpdatedAt: current.updatedAt, submissionScope: item.scope, submissionId: item.id, submissionRevision: item.revision };
}

export function dispatchReceipts(store, dispatch) {
  return { ...dispatch, deliveries: dispatch.deliveries.map(delivery => {
    const handoff = store.outbox(delivery.destination).find(item => item.id === delivery.handoffId);
    return { ...delivery, status: handoff?.status ?? "unavailable", acknowledgedAt: handoff?.acknowledgedAt ?? null };
  }) };
}

export function listDispatches(store) {
  return Object.values(store.admission.dispatches).map(dispatch => dispatchReceipts(store, dispatch));
}

export function dispatchReviewNotes(queue, { operationId, selections }) {
  if (typeof operationId !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(operationId))
    throw new TypeError("Invalid dispatch operation ID.");
  const { store } = queue;
  const rows = normalizedSelections(selections);
  const fingerprint = createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  const previous = store.admission.dispatches;
  if (Object.hasOwn(previous, operationId)) {
    if (previous[operationId].fingerprint !== fingerprint) throw new TypeError("Operation ID already used for a different dispatch.");
    return { dispatch: dispatchReceipts(store, previous[operationId]), handoffs: [] };
  }
  const targets = new Map();
  for (const row of rows) {
    const note = resolveNote(queue, row);
    for (const destination of row.destinations) {
      if (!store.notebooks.has(destination)) throw new TypeError("Unknown destination project.");
      const notes = targets.get(destination) || [];
      if (notes.some(item => item.id === note.id)) throw new TypeError("The same note was selected twice for a destination.");
      notes.push(note);
      targets.set(destination, notes);
    }
  }
  const handoffs = [...targets].map(([destination, notes]) => ({
    destination, handoff: store.buildHandoff(notes, { reviewDispatchId: operationId }),
  }));
  const dispatch = { operationId, fingerprint, createdAt: now(), deliveries: handoffs.map(({ destination, handoff }) => ({
    destination, handoffId: handoff.id, submissionIds: handoff.notes.map(note => note.submissionId),
  })) };
  const previousOutboxes = new Map(handoffs.map(({ destination }) => [destination, store.handoffs[destination]]));
  for (const { destination, handoff } of handoffs) store.handoffs[destination] = [...store.outbox(destination), handoff];
  store.admission.dispatches = { ...previous, [operationId]: dispatch };
  try { store.save(); }
  catch (error) {
    store.admission.dispatches = previous;
    for (const [destination, value] of previousOutboxes) {
      if (value === undefined) delete store.handoffs[destination]; else store.handoffs[destination] = value;
    }
    throw error;
  }
  return { dispatch: dispatchReceipts(store, dispatch), handoffs };
}
