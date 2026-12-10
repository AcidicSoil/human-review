import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { atomicWrite } from "../state.js";
import { ensureStateDir, stateDir } from "../paths.js";

const FILE = () => path.join(stateDir(), "notepad.json");
const MAX_NOTE_LENGTH = 4000;
const MAX_NOTES_PER_SCOPE = 1000;
const MAX_SELECTED_NOTES = 100;

function validScope(scope) {
  if (typeof scope !== "string" || !scope.trim() || scope.length > 512) {
    throw new TypeError("A non-empty scope (max 512 characters) is required.");
  }
  return scope;
}

function validText(text) {
  if (typeof text !== "string" || !text.trim()) throw new TypeError("Note text cannot be empty.");
  if (text.length > MAX_NOTE_LENGTH) throw new TypeError("Note text is too long (max 4000 characters).");
  return text.trim();
}

function validAttention(value) {
  if (value !== null && !["approval", "question", "decision"].includes(value)) throw new TypeError("Invalid user attention type.");
  return value;
}

function createNote(text, author, extra = {}) {
  const noteText = validText(text);
  if (author !== "agent" && author !== "user") throw new TypeError("Unknown note author.");
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(), text: noteText, author, status: "pending",
    createdAt: now, updatedAt: now, ...extra,
  };
}

/**
 * Durable, workspace-scoped notes, separate from review feedback batches.
 * The authenticated local server is the only writer; CLI and HUD use its API.
 */
export class NotepadStore {
  constructor() {
    try {
      const stored = JSON.parse(fs.readFileSync(FILE(), "utf8"));
      if (stored.version !== 1 || !stored.scopes || Array.isArray(stored.scopes)) {
        throw new Error("Unsupported notepad file format.");
      }
      this.scopes = Object.assign(Object.create(null), stored.scopes);
      this.groups = Object.assign(Object.create(null), stored.groups || {});
      this.reports = Object.assign(Object.create(null), stored.reports || {});
      this.handoffs = Object.assign(Object.create(null), stored.handoffs || {});
      this.sendIntents = Object.assign(Object.create(null), stored.sendIntents || {});
      this.admission = { items: Object.assign(Object.create(null), stored.admission?.items || {}), settings: stored.admission?.settings || {}, policyHistory: stored.admission?.policyHistory || {}, reviewGroups: Object.assign(Object.create(null), stored.admission?.reviewGroups || {}), dispatches: Object.assign(Object.create(null), stored.admission?.dispatches || {}), groupSubmissions: Object.assign(Object.create(null), stored.admission?.groupSubmissions || {}) };
      // Existing reports were stored as ordinary notes. Preserve their IDs
      // and source links while migrating them into their owner's inbox.
      for (const [scope, notes] of Object.entries(this.scopes)) {
        const incoming = notes.filter(note => note.bugReport && !note.promotedAt);
        if (!incoming.length) continue;
        const present = new Set((this.reports[scope] || []).map(note => note.id));
        this.reports[scope] = [
          ...(this.reports[scope] || []), ...incoming.filter(note => !present.has(note.id)),
        ];
        this.scopes[scope] = notes.filter(note => !incoming.includes(note));
      }
      this.notebooks = new Set(stored.notebooks || [
        ...Object.keys(this.scopes), ...Object.keys(this.reports), ...Object.keys(this.handoffs),
      ]);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.scopes = Object.create(null);
      this.groups = Object.create(null);
      this.reports = Object.create(null);
      this.handoffs = Object.create(null);
      this.sendIntents = Object.create(null);
      this.admission = { items: Object.create(null), settings: {}, policyHistory: {}, reviewGroups: Object.create(null), dispatches: Object.create(null), groupSubmissions: Object.create(null) };
      this.notebooks = new Set();
    }
  }

  list(scope) {
    return [...(this.scopes[validScope(scope)] || [])];
  }

  listReports(scope) {
    return [...(this.reports[validScope(scope)] || [])];
  }

  listScopes() {
    return [...this.notebooks].sort((a, b) => a.localeCompare(b));
  }

  findNote(id) {
    for (const owner of this.listScopes()) {
      const report = this.listReports(owner).find(item => item.id === id);
      if (report) return { owner, note: report, inInbox: true };
      const note = this.list(owner).find(item => item.id === id);
      if (note) return { owner, note, inInbox: false };
    }
    return null;
  }

  listWithReports(scope) {
    return this.list(scope).map(note => {
      if (!note.reportedTo?.length) return note;
      return {
        ...note,
        reportedTo: note.reportedTo.map(link => {
          const target = this.findNote(link.noteId);
          return { ...link, status: target?.note.status || "deleted", inInbox: !!target?.inInbox,
            ...(target && target.owner !== link.scope ? { currentScope: target.owner } : {}) };
        }),
      };
    });
  }

  deleteScope(scope) {
    validScope(scope);
    const notesDeleted = this.scopes[scope]?.length || 0;
    const handoffsDeleted = this.handoffs[scope]?.length || 0;
    const reportsDeleted = this.reports[scope]?.length || 0;
    if (!this.notebooks.has(scope)) return null;
    if (Object.values(this.admission.items).some(item => (item.scope === scope || item.sourceScope === scope) &&
        ["queued", "awaiting-human", "revising"].includes(item.state))) {
      throw new TypeError("Resolve pending submission reviews before deleting this notebook.");
    }
    if (Object.values(this.admission.items).some(item => item.scope === scope && item.kind === "message" && item.state === "published")) {
      throw new TypeError("This project has agent conversations. Retain its notebook to preserve conversation and delivery history.");
    }
    if (this.outbox(scope).some(item => item.reviewDispatchId)) throw new TypeError("This project has review dispatch receipts. Retain its notebook to preserve delivery history.");
    this.notebooks.delete(scope);
    delete this.scopes[scope];
    delete this.groups[scope];
    delete this.reports[scope];
    delete this.handoffs[scope];
    delete this.sendIntents[scope];
    this.save();
    return { scope, notesDeleted, reportsDeleted, handoffsDeleted };
  }

  add(scope, text, author = "user", attention = null, groupId = null, admissionId = null) {
    validScope(scope);
    const notes = this.scopes[scope] || [];
    if (notes.length >= MAX_NOTES_PER_SCOPE) throw new RangeError("Notepad is full (1000 notes per scope).");
    this.validateGroup(scope, groupId);
    const note = createNote(text, author, { ...(attention === null ? {} : { attention: validAttention(attention) }), ...(groupId === null ? {} : { groupId }) });
    if (admissionId) note.id = admissionId;
    const existed = this.notebooks.has(scope);
    const previous = this.scopes[scope];
    this.scopes[scope] = [...notes, note];
    this.notebooks.add(scope);
    try { this.save(); } catch (error) {
      if (previous === undefined) delete this.scopes[scope];
      else this.scopes[scope] = previous;
      if (!existed) this.notebooks.delete(scope);
      throw error;
    }
    return note;
  }

  listGroups(scope) {
    return [...(this.groups[validScope(scope)] || [])];
  }

  validateGroup(scope, id) {
    if (id !== null && !this.listGroups(scope).some(group => group.id === id)) {
      throw new TypeError("Unknown group in this project.");
    }
  }

  changeGroups(scope, { action, groupId, name, noteIds }) {
    validScope(scope);
    if (!["create", "assign", "rename", "remove"].includes(action)) throw new TypeError("Unknown group action.");
    if (action === "assign" && name !== undefined && groupId !== undefined) throw new TypeError("Choose an existing group or a new name, not both.");
    const groups = this.listGroups(scope);
    const selected = action === "assign" ? this.selectedNotes(scope, noteIds) : [];
    let group = null;
    const create = action === "create" || (action === "assign" && name !== undefined);
    if (create || action === "rename") {
      if (typeof name !== "string" || !name.trim() || name.trim().length > 80 ||
          name.trim().toLowerCase() === "ungrouped" ||
          groups.some(g => g.id !== (action === "rename" ? groupId : undefined) && g.name.toLowerCase() === name.trim().toLowerCase())) {
        throw new TypeError("Choose a unique group name (1–80 characters) within this project.");
      }
    }
    if (!create) {
      this.validateGroup(scope, groupId);
      if (groupId === null && action !== "assign") throw new TypeError("Choose a named group.");
      group = groups.find(g => g.id === groupId) || null;
    }
    if (create) {
      if (groups.length >= 1000) throw new RangeError("Project group limit reached.");
      group = { id: crypto.randomUUID(), name: name.trim() };
    }
    const previousGroups = this.groups[scope], previousNotes = this.scopes[scope];
    const previousItems = this.admission.items;
    const existed = this.notebooks.has(scope);
    const ids = new Set(selected.map(note => note.id));
    if (create) this.groups[scope] = [...groups, group];
    if (action === "rename") {
      group = { ...group, name: name.trim() };
      this.groups[scope] = groups.map(g => g.id === groupId ? group : g);
    }
    if (action === "remove") {
      this.groups[scope] = groups.filter(g => g.id !== groupId);
      const items = Object.assign(Object.create(null), previousItems);
      for (const item of Object.values(items)) {
        if (item.scope === scope && item.groupId === groupId && !item.kind && item.state !== "published") {
          items[item.id] = { ...item, groupId: null };
        }
      }
      this.admission.items = items;
    }
    if (action === "assign" || action === "remove") {
      this.scopes[scope] = this.list(scope).map(note => {
        if (!(action === "assign" ? ids.has(note.id) : note.groupId === groupId)) return note;
        const { groupId: _old, ...rest } = note;
        return action === "assign" && group ? { ...rest, groupId: group.id } : rest;
      });
    }
    this.notebooks.add(scope);
    try { this.save(); }
    catch (error) {
      if (previousGroups === undefined) delete this.groups[scope]; else this.groups[scope] = previousGroups;
      if (previousNotes === undefined) delete this.scopes[scope]; else this.scopes[scope] = previousNotes;
      this.admission.items = previousItems;
      if (!existed) this.notebooks.delete(scope);
      throw error;
    }
    return { group, groups: this.listGroups(scope), assigned: selected.length };
  }

  setPriority(scope, id, priority) {
    if (priority !== null && !["low", "medium", "high", "urgent"].includes(priority)) {
      throw new TypeError("Invalid note priority.");
    }
    return this.updateNote(scope, id, { priority });
  }

  setAttention(scope, id, attention) {
    return this.updateNote(scope, id, { attention: validAttention(attention) });
  }

  setStatus(scope, id, status) {
    if (status !== "pending" && status !== "done") throw new TypeError("Invalid note status.");
    return this.updateNote(scope, id, { status });
  }

  edit(scope, id, text) {
    return this.updateNote(scope, id, { text: validText(text) });
  }

  updateNote(scope, id, changes) {
    validScope(scope);
    const bucket = this.list(scope).some(note => note.id === id) ? this.scopes : this.reports;
    const notes = bucket[scope] || [];
    const index = notes.findIndex(note => note.id === id);
    if (index === -1) return null;
    const updatedAt = new Date(Math.max(Date.now(), Date.parse(notes[index].updatedAt) + 1)).toISOString();
    const note = { ...notes[index], ...changes, updatedAt };
    bucket[scope] = notes.map((item, at) => at === index ? note : item);
    try { this.save(); } catch (error) { bucket[scope] = notes; throw error; }
    return note;
  }

  remove(scope, id) {
    validScope(scope);
    const bucket = this.list(scope).some(note => note.id === id) ? this.scopes : this.reports;
    const notes = bucket[scope] || [];
    const removed = notes.find(note => note.id === id);
    if (!removed) return null;
    bucket[scope] = notes.filter(note => note.id !== id);
    try { this.save(); } catch (error) { bucket[scope] = notes; throw error; }
    return removed;
  }

  selectedNotes(scope, noteIds) {
    if (!Array.isArray(noteIds) || noteIds.length === 0 || noteIds.length > MAX_SELECTED_NOTES) {
      throw new TypeError("Select between 1 and 100 notes.");
    }
    if (noteIds.some(id => typeof id !== "string" || !id.trim())) {
      throw new TypeError("Each selected note ID must be a string.");
    }
    if (new Set(noteIds).size !== noteIds.length) {
      throw new TypeError("Duplicate note IDs are not allowed.");
    }
    const available = new Map(this.list(scope).map(note => [note.id, note]));
    if (noteIds.some(id => !available.has(id))) throw new TypeError("Unknown selected note ID.");
    return noteIds.map(id => available.get(id));
  }

  move(scope, destination, noteIds, { all = false, expectedNoteIds } = {}) {
    validScope(scope);
    validScope(destination);
    if (scope === destination) throw new TypeError("Choose another project notebook.");
    if (!this.notebooks.has(destination)) throw new TypeError("Unknown destination notebook.");
    if (all && noteIds !== undefined) throw new TypeError("Move all does not accept selected note IDs.");
    const moved = (all ? this.list(scope) : this.selectedNotes(scope, noteIds)).map(({ groupId: _groupId, ...note }) => note);
    if (!moved.length) throw new TypeError("No notes to move.");
    if (expectedNoteIds !== undefined && (!all || !Array.isArray(expectedNoteIds) ||
        expectedNoteIds.length !== moved.length || new Set(expectedNoteIds).size !== moved.length ||
        moved.some(note => !expectedNoteIds.includes(note.id)))) {
      throw new TypeError("Notebook contents changed. Refresh and confirm the current contents.");
    }
    const targetNotes = this.list(destination);
    if (targetNotes.length + moved.length > MAX_NOTES_PER_SCOPE) {
      throw new RangeError("Destination notebook is full (1000 notes per scope).");
    }
    const movedIds = new Set(moved.map(note => note.id));
    if (this.pendingSends(scope).some(intent => intent.notes.some(note => movedIds.has(note.id)))) {
      throw new TypeError("Resolve prepared deliveries before moving their notes.");
    }
    const previousSource = this.scopes[scope];
    const previousDestination = this.scopes[destination];
    this.scopes[scope] = this.list(scope).filter(note => !movedIds.has(note.id));
    this.scopes[destination] = [...targetNotes, ...moved];
    try { this.save(); }
    catch (error) {
      this.scopes[scope] = previousSource;
      if (previousDestination === undefined) delete this.scopes[destination];
      else this.scopes[destination] = previousDestination;
      throw error;
    }
    return moved;
  }

  /** Promote an inbox report without changing its permanent ID or source link. */
  promoteReport(scope, id) {
    validScope(scope);
    const report = this.listReports(scope).find(item => item.id === id);
    if (!report) return null;
    const notes = this.list(scope);
    if (notes.length >= MAX_NOTES_PER_SCOPE) {
      throw new RangeError("Notepad is full (1000 notes per scope).");
    }
    const promoted = { ...report, promotedAt: new Date().toISOString() };
    this.reports[scope] = this.listReports(scope).filter(item => item.id !== id);
    this.scopes[scope] = [...notes, promoted];
    this.save();
    return promoted;
  }

  /** Report a tool failure without moving the originating note or sending a handoff. */
  previewReport(scope, noteId, destination, { expected, actual, steps } = {}) {
    validScope(scope);
    validScope(destination);
    if (!path.isAbsolute(destination) || !fs.existsSync(destination) ||
        !fs.statSync(destination).isDirectory() || path.resolve(scope) === path.resolve(destination)) {
      throw new TypeError("Choose a different, existing tool project directory.");
    }
    destination = path.resolve(destination);
    const details = {
      expected: validText(expected), actual: validText(actual), steps: validText(steps),
    };
    const source = this.list(scope);
    const original = source.find(note => note.id === noteId);
    if (!original) return null;
    const existing = original.reportedTo?.find(link => link.scope === destination);
    if (existing) {
      const current = this.findNote(existing.noteId);
      if (current) return { destination, original, details, existing: current.note };
    }
    return { destination, original, details };
  }

  reportIssue(scope, noteId, destination, body, admissionId = null, revisedText = null) {
    const preview = this.previewReport(scope, noteId, destination, body);
    if (!preview) return null;
    if (preview.existing) return preview.existing;
    const { original, details } = preview;
    destination = preview.destination;
    const target = this.listReports(destination);
    const source = this.list(scope);
    if (target.length >= MAX_NOTES_PER_SCOPE) {
      throw new RangeError("Destination inbox is full (1000 reports per scope).");
    }
    const report = createNote(revisedText ?? original.text, "agent", {
      bugReport: { sourceScope: scope, sourceNoteId: noteId, ...details },
    });
    if (admissionId) report.id = admissionId;
    const hadDestination = this.notebooks.has(destination);
    const previousTarget = this.reports[destination];
    const previousSource = this.scopes[scope];
    this.reports[destination] = [...target, report];
    this.scopes[scope] = source.map(note => note.id === noteId ? {
      ...note,
      reportedTo: [...(note.reportedTo || []).filter(link => link.scope !== destination),
        { scope: destination, noteId: report.id }],
    } : note);
    this.notebooks.add(destination);
    try { this.save(); }
    catch (error) {
      if (previousTarget === undefined) delete this.reports[destination];
      else this.reports[destination] = previousTarget;
      this.scopes[scope] = previousSource;
      if (!hadDestination) this.notebooks.delete(destination);
      throw error;
    }
    return report;
  }

  pendingSends(scope) {
    return [...(this.sendIntents[validScope(scope)] || [])];
  }

  cancelPreparedSend(scope, operationId) {
    const pending = this.pendingSends(scope);
    const matching = pending.find(intent => intent.operationId === operationId);
    if (!matching) return null;
    this.sendIntents[scope] = pending.filter(intent => intent.operationId !== operationId);
    try { this.save(); }
    catch (error) { this.sendIntents[scope] = pending; throw error; }
    return matching;
  }

  prepareSend(scope, noteIds, operationId) {
    if (typeof operationId !== "string" || !/^[a-f0-9-]{36}$/.test(operationId)) {
      throw new TypeError("Invalid handoff operation ID.");
    }
    const pending = this.pendingSends(scope);
    const existing = [...pending, ...this.outbox(scope)].find(item => item.operationId === operationId);
    if (existing) {
      if (JSON.stringify(existing.notes.map(note => note.id)) !== JSON.stringify(noteIds)) {
        throw new TypeError("Operation ID already used for different notes.");
      }
      return existing;
    }
    const selected = this.selectedNotes(scope, noteIds);
    if (pending.some(intent => intent.notes.some(note => noteIds.includes(note.id)))) {
      throw new TypeError("Selected notes have a prepared delivery. Resolve that delivery first.");
    }
    const intent = {
      operationId, createdAt: new Date().toISOString(),
      notes: selected.map(({ id, text, author, createdAt }) => ({ id, text, author, createdAt })),
    };
    const previous = this.sendIntents[scope];
    this.sendIntents[scope] = [...pending, intent];
    try { this.save(); }
    catch (error) {
      if (previous === undefined) delete this.sendIntents[scope];
      else this.sendIntents[scope] = previous;
      throw error;
    }
    return intent;
  }

  /** Only explicitly selected note IDs enter a handoff. Handoffs never execute notes. */
  send(scope, noteIds, { operationId } = {}) {
    if (operationId !== undefined) {
      if (typeof operationId !== "string" || !/^[a-f0-9-]{36}$/.test(operationId)) {
        throw new TypeError("Invalid handoff operation ID.");
      }
      const existing = this.outbox(scope).find(item => item.operationId === operationId);
      if (existing) {
        if (JSON.stringify(existing.notes.map(note => note.id)) !== JSON.stringify(noteIds)) {
          throw new TypeError("Operation ID already used for different notes.");
        }
        return existing;
      }
    }
    const pending = this.pendingSends(scope);
    const prepared = pending.find(intent => intent.operationId === operationId);
    if (prepared && JSON.stringify(prepared.notes.map(note => note.id)) !== JSON.stringify(noteIds)) {
      throw new TypeError("Operation ID already used for different notes.");
    }
    if (!prepared && pending.some(intent => intent.notes.some(note => Array.isArray(noteIds) && noteIds.includes(note.id)))) {
      throw new TypeError("Selected notes have a prepared delivery. Resolve that delivery first.");
    }
    const selected = prepared?.notes || this.selectedNotes(scope, noteIds);
    return this.sendSnapshots(scope, selected, { operationId, prepared });
  }

  buildHandoff(selected, { operationId, id = crypto.randomUUID(), reviewDispatchId } = {}) {
    return {
      id, status: "pending", createdAt: new Date().toISOString(), acknowledgedAt: null,
      ...(operationId === undefined ? {} : { operationId }),
      ...(reviewDispatchId === undefined ? {} : { reviewDispatchId }),
      notes: selected.map(note => ({
        id: note.id, text: note.text, author: note.author, createdAt: note.createdAt,
        ...(reviewDispatchId === undefined ? {} : { sourceScope: note.sourceScope, sourceUpdatedAt: note.sourceUpdatedAt,
          submissionScope: note.submissionScope, submissionId: note.submissionId, submissionRevision: note.submissionRevision }),
      })),
    };
  }

  // Admission feedback uses the same durable handoff, without publishing a note.
  sendSnapshots(scope, selected, { operationId, prepared, id = crypto.randomUUID() } = {}) {
    validScope(scope);
    const handoff = this.buildHandoff(selected, { operationId, id });
    const previous = this.handoffs[scope];
    const previousIntents = this.sendIntents[scope];
    const existed = this.notebooks.has(scope);
    this.notebooks.add(scope);
    if (prepared) this.sendIntents[scope] = this.pendingSends(scope).filter(intent => intent.operationId !== operationId);
    this.handoffs[scope] = [...this.outbox(scope), handoff];
    try { this.save(); }
    catch (error) {
      if (previous === undefined) delete this.handoffs[scope];
      else this.handoffs[scope] = previous;
      if (previousIntents === undefined) delete this.sendIntents[scope];
      else this.sendIntents[scope] = previousIntents;
      if (!existed) this.notebooks.delete(scope);
      throw error;
    }
    return handoff;
  }

  outbox(scope) {
    return [...(this.handoffs[validScope(scope)] || [])];
  }

  inbox(scope) {
    return this.outbox(scope).filter(handoff => handoff.status === "pending");
  }

  ack(scope, handoffId) {
    const items = this.outbox(scope);
    const matching = items.find(item => item.id === handoffId);
    if (!matching) return null;
    if (matching.status === "acknowledged") return matching;
    const updated = { ...matching, status: "acknowledged", acknowledgedAt: new Date().toISOString() };
    this.handoffs[scope] = items.map(item => item.id === handoffId ? updated : item);
    try { this.save(); } catch (error) { this.handoffs[scope] = items; throw error; }
    return updated;
  }

  save() {
    ensureStateDir();
    atomicWrite(FILE(), JSON.stringify({
      version: 1, notebooks: this.listScopes(), scopes: this.scopes,
      reports: this.reports, handoffs: this.handoffs, sendIntents: this.sendIntents, groups: this.groups, admission: this.admission,
    }, null, 2) + "\n");
  }
}
