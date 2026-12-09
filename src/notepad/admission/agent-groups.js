import { createHash } from "node:crypto";
import { planReviewGroups, changeReviewGroups, reviewGroups } from "./review-groups.js";

const pending = item => item && !item.historyDeletedAt && ["queued", "awaiting-human"].includes(item.state);
const validOperation = value => typeof value === "string" && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);

function assertAssignable(queue, ids) {
  if (!Array.isArray(ids) || !ids.every(id => pending(queue.items[id]))) throw new TypeError("Select unpublished, pending submissions.");
  if (reviewGroups(queue.store).some(group => group.createdBy !== "agent" && group.submissionIds.some(id => ids.includes(id))))
    throw new TypeError("Human-managed Review group membership cannot be changed by agents.");
}

export function changeAgentReviewGroup(queue, body) {
  const { action, groupId, submissionIds } = body;
  if (action !== "create" && action !== "ungroup") {
    const group = queue.store.admission.reviewGroups[groupId];
    if (group?.createdBy !== "agent") throw new TypeError("Select an agent-created Review group.");
    assertAssignable(queue, group.submissionIds.filter(id => queue.items[id]?.state !== "withdrawn"));
  }
  if (["create", "assign", "ungroup"].includes(action)) assertAssignable(queue, submissionIds);
  return changeReviewGroups(queue, { ...body, createdBy: "agent" });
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
