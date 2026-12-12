import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { AdmissionQueue } from "./admission/queue.js";
import { reviewGroups, savedReviewGroups, changeReviewGroups, dispatchReviewNotes, listDispatches } from "./admission/review-groups.js";
import { submitAgentGroup, changeAgentReviewGroup, withdrawAgentSubmission } from "./admission/agent-groups.js";
import { ConversationInbox, normalizeMessage, messageArtifactIds } from "./conversations.js";
import { registeredArtifactRefs } from "./artifacts.js";
import { createReviewer, checkReviewerConnection } from "./admission/reviewer.js";
import { listLmStudioModels } from "./admission/lmstudio.js";
import { normalizeReviewer } from "./admission/config.js";
import { discoverLocalProfiles } from "./admission/local-system-one.js";
import { NotepadStore } from "./store.js";
import { presentNote } from "./markdown.js";
import { createNotepadWindowRegistry } from "./windows.js";
import { readWorkspaceState, writeWorkspaceDraft, writeWorkspaceView } from "./workspace-state.js";

const template = new URL("./index.html", import.meta.url);
const widgetTemplate = new URL("./admission/widget.html", import.meta.url);
const MAX_WAIT_MS = 25000;

/** Notepad delivery is independent of review Send/Poll/Ack and feedback batches. */
export function createNotepadRoute({ token, viewToken, reviewRunner }) {
  let store;
  const notepad = () => (store ||= new NotepadStore());
  const humanToken = randomBytes(24).toString("hex");
  let queue, reviewer;
  const admission = () => (queue ||= new AdmissionQueue(notepad()));
  const kickReview = () => {
    reviewer ||= createReviewer(admission(), reviewRunner ? { run: reviewRunner } : {});
    reviewer.kick();
  };
  const human = req => req.headers["x-human-review-decision"] === humanToken;
  const waiting = new Map();
  const windows = createNotepadWindowRegistry();

  const badInput = (error, res, json) => {
    if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
    json(res, 400, { error: error.message });
  };

  const finish = (scope, payload, json) => {
    const listener = waiting.get(scope);
    if (!listener) return;
    waiting.delete(scope);
    clearTimeout(listener.timer);
    json(listener.res, 200, payload);
  };

  const handle = async ({ req, res, url, json, readBody }) => {
    const route = url.pathname;
    const scope = url.searchParams.get("scope");

    if (route === "/notepad/" + viewToken + "/admission-session" && req.method === "GET") {
      if (req.headers["x-human-review-token"] !== token) { json(res, 401, { error: "Missing API credential." }); return true; }
      res.setHeader("cache-control", "no-store");
      json(res, 200, { decisionToken: humanToken });
      return true;
    }

    if (route === "/notepad/" + viewToken + "/widget" && req.method === "GET") {
      const theme = admission().settings.theme === "dark" ? "dark" : "light";
      const html = fs.readFileSync(widgetTemplate, "utf8");
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
        "x-content-type-options": "nosniff", "x-frame-options": "DENY" });
      res.end(html.replace("__TOKEN__", token).replace("__DECISION_TOKEN__", humanToken).replace("__THEME__", theme).replace("__BRAND_THEME__", theme));
      return true;
    }

    if (route === "/notepad/" + viewToken && req.method === "GET") {
      const html = fs.readFileSync(template, "utf8");
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
      });
      res.end(html.replace("__TOKEN__", token).replace("__DECISION_TOKEN__", humanToken));
      return true;
    }

    if (route === "/api/notepad/window/connect" && req.method === "GET") {
      try {
        notepad().list(scope);
        windows.connect(scope, res);
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/window/status" && req.method === "GET") {
      json(res, 200, windows.status());
      return true;
    }

    if (route === "/api/notepad/window/activate" && req.method === "POST") {
      try {
        notepad().list(scope);
        json(res, 200, windows.activate(scope, ["admission", "needs-you"].includes(url.searchParams.get("route")) ? "admission" : url.searchParams.get("route") === "inbox" ? "inbox" : undefined));
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/open" && req.method === "GET") {
      try {
        notepad().list(scope);
        json(res, 200, { path: "/notepad/" + viewToken + "?scope=" + encodeURIComponent(scope) + "&route=inbox" });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/scopes" && req.method === "GET") {
      json(res, 200, { scopes: notepad().listScopes() });
      return true;
    }

    if (route === "/api/notepad/workspace" && req.method === "GET") {
      try {
        const store = notepad();
        const available = store.listScopes();
        const requested = new Set(url.searchParams.getAll("scope"));
        if ([...requested].some(owner => !available.includes(owner))) {
          throw new TypeError("Unknown project notebook in workspace selection.");
        }
        const scopes = requested.size ? available.filter(owner => requested.has(owner)) : available;
        const workspaceState = readWorkspaceState();
        json(res, 200, {
          workspaceState: { ...workspaceState, drafts: workspaceState.drafts.filter(draft => scopes.includes(draft.owner)) },
          savedReviewGroups: savedReviewGroups(store, scopes),
          projects: scopes.map(owner => ({
            scope: owner,
            groups: store.listGroups(owner),
            notes: store.listWithReports(owner).map(presentNote),
            reports: store.listReports(owner).map(presentNote),
            handoffs: store.outbox(owner),
            pendingSends: store.pendingSends(owner),
          })),
        });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/workspace/draft" && req.method === "POST") {
      try {
        const body = await readBody(req);
        if (!notepad().listScopes().includes(scope)) throw new TypeError("Unknown draft owner.");
        json(res, 200, writeWorkspaceDraft(scope, body.id, body.draft));
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    if (route === "/api/notepad/workspace/view" && req.method === "POST") {
      try {
        const body = await readBody(req);
        json(res, 200, writeWorkspaceView(body.name, body.view));
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    if (route === "/api/notepad/scope" && req.method === "DELETE") {
      try {
        const store = notepad();
        if (store.pendingSends(scope).length) {
          json(res, 409, { error: "Resolve prepared deliveries before deleting the notebook." });
          return true;
        }
        if (req.headers["content-type"]?.includes("application/json")) {
          const { expected } = await readBody(req);
          if (!expected || expected.notes !== store.list(scope).length ||
              expected.reports !== store.listReports(scope).length || expected.handoffs !== store.outbox(scope).length) {
            json(res, 409, { error: "Notebook contents changed. Refresh and confirm the new counts." });
            return true;
          }
        }
        const removed = store.deleteScope(scope);
        json(res, removed ? 200 : 404, removed || { error: "Unknown notebook." });
        if (removed) finish(scope, { status: "deleted" }, json);
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/groups" && ["GET", "POST"].includes(req.method)) {
      try {
        if (req.method === "GET") json(res, 200, { groups: notepad().listGroups(scope) });
        else {
          const body = await readBody(req);
          json(res, 200, notepad().changeGroups(scope, body));
        }
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    if (route === "/api/notepad/conversations" && req.method === "GET") {
      const threads = new ConversationInbox(admission()).list(scope);
      for (const thread of threads) {
        const ids = [...new Set(thread.messages.flatMap(item => messageArtifactIds(item.message)))];
        thread.artifacts = registeredArtifactRefs(thread.scope, ids, { strict: false });
        const deliveries = new Map(notepad().outbox(thread.scope).map(h => [h.id, h.status]));
        thread.deliveries = Object.fromEntries(thread.messages.flatMap(m => (m.events || []).map(e => [e.handoffId, deliveries.get(e.handoffId) || "unavailable"])));
      }
      json(res, 200, { threads });
      return true;
    }
    if (route === "/api/notepad/conversations" && req.method === "POST") {
      try {
        const body = normalizeMessage(await readBody(req));
        registeredArtifactRefs(scope, messageArtifactIds(body));
        const submission = new ConversationInbox(admission()).submit(scope, body);
        kickReview();
        json(res, 202, { submission });
      } catch (error) { badInput(error, res, json); }
      return true;
    }
    const conversationRoute = route.match(/^\/api\/notepad\/conversations\/([a-f0-9-]+)\/action$/);
    if (conversationRoute && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const inbox = new ConversationInbox(admission());
        const result = inbox.act(conversationRoute[1], await readBody(req));
        if (result.handoff?.status === "pending") {
          const thread = inbox.list().find(t => t.id === conversationRoute[1]);
          finish(thread.scope, { handoff: result.handoff }, json);
        }
        json(res, 200, result);
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    if (route === "/api/notepad/admission" && req.method === "GET") {
      kickReview();
      const gate = admission();
      json(res, 200, { submissions: gate.historyList(), settings: gate.settings, resourceWait: reviewer.resourceWait(), reviewGroups: reviewGroups(notepad()), dispatches: listDispatches(notepad()), projects: notepad().listScopes() });
      return true;
    }
    if (route === "/api/notepad/admission/agent-groups/withdraw" && req.method === "POST") {
      try { json(res, 200, { submission: withdrawAgentSubmission(admission(), await readBody(req)) }); }
      catch (error) { badInput(error, res, json); }
      return true;
    }
    if (route === "/api/notepad/admission/agent-groups" && ["GET", "POST", "PATCH"].includes(req.method)) {
      try {
        if (req.method === "GET") json(res, 200, { groups: reviewGroups(notepad()) });
        else if (req.method === "PATCH") json(res, 200, { group: changeAgentReviewGroup(admission(), await readBody(req)) });
        else {
          const receipt = submitAgentGroup(admission(), await readBody(req));
          kickReview();
          json(res, 202, { receipt });
        }
      } catch (error) { badInput(error, res, json); }
      return true;
    }
    if (["/api/notepad/admission/groups", "/api/notepad/admission/dispatch"].includes(route) && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const body = await readBody(req);
        if (route.endsWith("/groups")) json(res, 200, { group: changeReviewGroups(admission(), body) });
        else {
          const { dispatch, handoffs } = dispatchReviewNotes(admission(), body);
          json(res, 200, { dispatch });
          for (const { destination, handoff } of handoffs) finish(destination, { handoff }, json);
        }
      } catch (error) { badInput(error, res, json); }
      return true;
    }
    if (route === "/api/notepad/admission/settings" && req.method === "PATCH") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const settings = admission().configure(await readBody(req));
        kickReview();
        json(res, 200, { settings });
      }
      catch (error) { badInput(error, res, json); }
      return true;
    }
    if (route === "/api/notepad/admission/reviewer/models" && req.method === "GET") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        if (url.searchParams.get("provider") === "lmstudio") {
          const config = normalizeReviewer({ provider: "lmstudio", model: "inventory", baseUrl: url.searchParams.get("baseUrl") || "" });
          const models = await listLmStudioModels(config, AbortSignal.timeout(10000));
          json(res, 200, { profiles: models.map(name => ({ name, model: name, available: true })) });
          return true;
        }
        const profiles = await discoverLocalProfiles(AbortSignal.timeout(10000));
        json(res, 200, { profiles: profiles.map(({ name, model, modelPresent }) => ({ name, model, available: modelPresent })) });
      } catch { json(res, 503, { error: "Local model inventory unavailable." }); }
      return true;
    }
    if (route === "/api/notepad/admission/reviewer/test" && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const { unloadAfterTest = admission().settings.unloadAfterTest, ...config } = await readBody(req);
        json(res, 200, await checkReviewerConnection(config, undefined, { unloadAfterTest }));
      }
      catch (error) { badInput(error, res, json); }
      return true;
    }
    const decisionRoute = route.match(/^\/api\/notepad\/admission\/([a-f0-9-]+)\/decision$/);
    if (decisionRoute && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const { revision, action, feedback, reviewRound } = await readBody(req);
        const submission = admission().decide(decisionRoute[1], revision, action, feedback, "human", reviewRound);
        if (action === "regenerate") {
          const origin = submission.sourceScope || submission.scope;
          const handoff = notepad().inbox(origin).find(item => item.id === submission.handoffId);
          if (handoff) finish(origin, { handoff }, json);
        }
        kickReview();
        json(res, 200, { submission });
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    const historyRoute = route.match(/^\/api\/notepad\/admission\/([a-f0-9-]+)\/history$/);
    if (historyRoute && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const body = await readBody(req);
        const submission = admission().historyAction(historyRoute[1], body);
        if (body.action === "regenerate" && submission.handoffId) {
          const origin = submission.sourceScope || submission.scope;
          const handoff = notepad().inbox(origin).find(item => item.id === submission.handoffId);
          if (handoff) finish(origin, { handoff }, json);
        }
        kickReview();
        json(res, 200, { submission });
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    const revisionRoute = route.match(/^\/api\/notepad\/admission\/([a-f0-9-]+)\/revise$/);
    if (revisionRoute && req.method === "POST") {
      try {
        const { revision, text, message } = await readBody(req);
        const item = admission().get(revisionRoute[1], revision);
        let content = text;
        if (item.kind === "message") {
          content = normalizeMessage(message);
          registeredArtifactRefs(scope, messageArtifactIds(content));
        }
        const submission = admission().revise(revisionRoute[1], revision, content, scope);
        kickReview();
        json(res, 202, { submission });
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    if (route === "/api/notepad" && req.method === "GET") {
      try {
        json(res, 200, {
          groups: notepad().listGroups(scope),
          notes: notepad().listWithReports(scope).map(presentNote),
          reports: notepad().listReports(scope).map(presentNote),
          handoffs: notepad().outbox(scope),
          pendingSends: notepad().pendingSends(scope),
        });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad" && req.method === "POST") {
      try {
        const body = await readBody(req);
        const store = notepad();
        if (body.existingScope === true && !store.listScopes().includes(scope)) {
          json(res, 409, { error: "Project notebook no longer exists. Refresh before capturing." });
          return true;
        }
        if (!human(req) || body.author === "agent") {
          const submission = admission().submit(scope, body);
          kickReview();
          json(res, 202, { submission });
        } else {
          json(res, 201, { note: presentNote(store.add(scope, body.text, body.author || "user", body.attention, body.groupId)) });
        }
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/report" && req.method === "POST") {
      try {
        const body = await readBody(req);
        if (!human(req)) {
          const submission = admission().submitReport(scope, body);
          kickReview();
          json(res, 202, { submission });
        } else {
          const report = notepad().reportIssue(scope, body.noteId, body.destination, body);
          json(res, report ? 201 : 404, report ? { report: presentNote(report) } : { error: "Unknown source note." });
        }
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/reports" && req.method === "GET") {
      try {
        json(res, 200, { reports: notepad().listReports(scope).map(presentNote) });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    const promoteRoute = route.match(/^\/api\/notepad\/reports\/([a-f0-9-]+)\/promote$/);
    if (promoteRoute && req.method === "POST") {
      try {
        const note = notepad().promoteReport(scope, promoteRoute[1]);
        json(res, note ? 200 : 404, note ? { note: presentNote(note) } : { error: "Unknown inbox report." });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/move" && req.method === "POST") {
      try {
        const body = await readBody(req);
        const moved = notepad().move(scope, body.destination, body.noteIds, { all: body.all === true, expectedNoteIds: body.expectedNoteIds });
        json(res, 200, { destination: body.destination, moved });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/send/cancel" && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const body = await readBody(req);
        const cancelled = notepad().cancelPreparedSend(scope, body.operationId);
        json(res, cancelled ? 200 : 409, cancelled ? { cancelled: cancelled.operationId } : { error: "Prepared delivery no longer exists; check receipts." });
      } catch (error) { badInput(error, res, json); }
      return true;
    }

    if (route === "/api/notepad/send/prepare" && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const body = await readBody(req);
        json(res, 200, { intent: notepad().prepareSend(scope, body.noteIds, body.operationId) });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/send" && req.method === "POST") {
      if (!human(req)) { json(res, 403, { error: "Human review credential required." }); return true; }
      try {
        const body = await readBody(req);
        const store = notepad();
        const replay = body.operationId !== undefined && store.outbox(scope).some(item => item.operationId === body.operationId);
        const handoff = store.send(scope, body.noteIds, { operationId: body.operationId });
        json(res, replay ? 200 : 201, { handoff });
        if (!replay) finish(scope, { handoff }, json);
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/inbox" && req.method === "GET") {
      try {
        json(res, 200, { handoffs: notepad().inbox(scope) });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/ack" && req.method === "POST") {
      try {
        const body = await readBody(req);
        if (typeof body.handoffId !== "string" || !body.handoffId) throw new TypeError("A handoff ID is required.");
        const handoff = notepad().ack(scope, body.handoffId);
        json(res, handoff ? 200 : 404, handoff ? { handoff } : { error: "Unknown handoff." });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (route === "/api/notepad/poll" && req.method === "GET") {
      try {
        const inbox = notepad().inbox(scope);
        if (inbox.length) {
          json(res, 200, { handoff: inbox[0] });
          return true;
        }
        const timeout = Number(url.searchParams.get("timeout") || MAX_WAIT_MS);
        if (!Number.isFinite(timeout) || timeout < 1 || timeout > MAX_WAIT_MS) {
          throw new TypeError("Invalid poll timeout.");
        }
        // A single waiting agent per workspace, matching the Human Review poll contract.
        finish(scope, { status: "superseded" }, json);
        const listener = { res, timer: null };
        listener.timer = setTimeout(() => finish(scope, { status: "timeout" }, json), timeout);
        waiting.set(scope, listener);
        res.on("close", () => {
          if (waiting.get(scope) !== listener) return;
          clearTimeout(listener.timer);
          waiting.delete(scope);
        });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    const noteRoute = route.match(/^\/api\/notepad\/([a-f0-9-]+)$/);
    if (noteRoute && req.method === "PATCH") {
      try {
        const body = await readBody(req);
        const store = notepad();
        if (Object.hasOwn(body, "expectedUpdatedAt")) {
          const existing = [...store.list(scope), ...store.listReports(scope)].find(item => item.id === noteRoute[1]);
          if (existing && existing.updatedAt !== body.expectedUpdatedAt) {
            json(res, 409, { error: "Note changed since editing began. Refresh and review before saving." });
            return true;
          }
        }
        if (Object.hasOwn(body, "priority") && ["attention", "text", "status"].some(key => Object.hasOwn(body, key))) {
          throw new TypeError("Update priority separately from other note changes.");
        }
        if (Object.hasOwn(body, "attention") && (Object.hasOwn(body, "text") || Object.hasOwn(body, "status"))) {
          throw new TypeError("Update attention separately from note text and completion.");
        }
        if (Object.hasOwn(body, "text") && !human(req)) {
          const submission = admission().submitEdit(scope, noteRoute[1], body.text);
          kickReview();
          json(res, 202, { submission });
          return true;
        }
        const note = Object.hasOwn(body, "priority") ? store.setPriority(scope, noteRoute[1], body.priority)
          : Object.hasOwn(body, "attention") ? store.setAttention(scope, noteRoute[1], body.attention)
          : Object.hasOwn(body, "text") ? store.edit(scope, noteRoute[1], body.text)
          : store.setStatus(scope, noteRoute[1], body.status);
        json(res, note ? 200 : 404, note ? { note: presentNote(note) } : { error: "Unknown note." });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    if (noteRoute && req.method === "DELETE") {
      try {
        const store = notepad();
        if (req.headers["content-type"]?.includes("application/json")) {
          const { expectedUpdatedAt } = await readBody(req);
          const existing = [...store.list(scope), ...store.listReports(scope)].find(item => item.id === noteRoute[1]);
          if (existing && expectedUpdatedAt !== existing.updatedAt) {
            json(res, 409, { error: "Record changed. Refresh and confirm deletion again." });
            return true;
          }
        }
        const note = store.remove(scope, noteRoute[1]);
        json(res, note ? 200 : 404, note ? { deletedId: note.id } : { error: "Unknown note." });
      } catch (error) {
        badInput(error, res, json);
      }
      return true;
    }

    return false;
  };

  const resume = setImmediate(() => {
    try { kickReview(); } catch (error) { console.error("Admission recovery unavailable:", error.message); }
  });
  return { handle, humanToken, hasOpenWindows: () => windows.hasOpenWindows() || !!reviewer?.busy(), close() { clearImmediate(resume); reviewer?.close(); windows.close(); } };
}
