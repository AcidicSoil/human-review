import fs from "node:fs";
import path from "node:path";
import { atomicWrite } from "../state.js";
import { ensureStateDir, stateDir } from "../paths.js";

const file = () => path.join(stateDir(), "notepad-workspace.json");

export function readWorkspaceState() {
  try {
    const state = JSON.parse(fs.readFileSync(file(), "utf8"));
    if (state.version !== 1 || !Array.isArray(state.drafts) || !Array.isArray(state.views)) {
      throw new Error("Invalid workspace state.");
    }
    return state;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { version: 1, drafts: [], views: [] };
  }
}

function save(state) {
  ensureStateDir();
  atomicWrite(file(), JSON.stringify(state, null, 2) + "\n");
  return state;
}

export function writeWorkspaceDraft(owner, id, draft) {
  if (typeof owner !== "string" || !owner.trim() || owner.length > 512 ||
      (id !== null && (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)))) {
    throw new TypeError("Invalid draft owner or record.");
  }
  if (draft !== null && (!draft || typeof draft.text !== "string" || draft.text.length > 4000 ||
      (draft.base !== null && typeof draft.base !== "string"))) {
    throw new TypeError("Invalid draft content.");
  }
  const state = readWorkspaceState();
  state.drafts = state.drafts.filter(item => item.owner !== owner || item.id !== id);
  if (draft !== null) state.drafts.push({ owner, id, text: draft.text, base: draft.base });
  return save(state);
}

export function writeWorkspaceView(name, view) {
  if (typeof name !== "string" || !name.trim() || name.length > 80 ||
      !view || typeof view.query !== "string" || view.query.length > 4000 ||
      !["all", "notes", "reports", "handoffs", "conversations"].includes(view.kind) ||
      !["all", "pending", "done", "sent"].includes(view.status) ||
      !["group", "project", "type", "none", "status"].includes(view.group) ||
      !["oldest", "newest", "title"].includes(view.sort) ||
      (view.scopes !== null && (!Array.isArray(view.scopes) ||
        view.scopes.some(owner => typeof owner !== "string" || !owner.trim() || owner.length > 512)))) {
    throw new TypeError("Invalid saved view.");
  }
  const state = readWorkspaceState();
  const entry = { name: name.trim(), query: view.query, kind: view.kind, status: view.status,
    group: view.group, sort: view.sort, scopes: view.scopes === null ? null : [...new Set(view.scopes)] };
  state.views = state.views.filter(item => item.name !== entry.name);
  if (state.views.length >= 100) throw new RangeError("Saved view limit reached.");
  state.views.push(entry);
  return save(state);
}
