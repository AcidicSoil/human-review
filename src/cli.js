#!/usr/bin/env node
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { canonicalTarget, ensureStateDir, SERVER_PROTOCOL, serverPath, statePath, targetKey } from "./paths.js";
import { installSkills, shellQuote } from "./setup.js";
import { resolveNotesScope } from "./notepad/scope.js";
import { openBrowser } from "./review-shared/browser-open.js";
import { launchWidget } from "./notepad/admission/desktop-launch.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.join(here, "..", "package.json"), "utf8"));

const HELP = `human-review ${pkg.version}

  human-review <file-or-localhost-url> Open a file or localhost page for review
  human-review poll <target>          Block until the user hits Send, then print the batch as JSON
      --ack                        Acknowledge the last batch, then wait for the next
      --timeout <secs>             Give up with {"status":"timeout"} after this long (default: wait for Send)
  human-review status <target>        Report whether feedback is waiting, without blocking
  human-review notes status           Check for an existing HUD without opening one
  human-review notes open             Focus/reuse the existing HUD, or open the first
  human-review notes widget           Launch the Windows review companion
  human-review notes submissions      Read admission proposals for this project
  human-review notes message <file.json>  Submit a threaded message or decision cards
  human-review notes conversations    List approved project threads
  human-review notes revise-message <id> <revision> <file.json>  Revise a proposed message
  human-review notes revise <id> <revision> <text>  Resubmit requested revision
  human-review notes add <text>       Submit an agent note for admission review
      --attention <type>           Flag approval, question, or decision
      --group <id>                 Assign the new note to an existing group
  human-review notes groups           List groups for the selected project
  human-review notes group-create <name> [<note-id> ...]   Create a named group
  human-review notes group-rename <id> <name> Rename a group
  human-review notes group-remove <id>     Remove group, preserve notes
  human-review notes group-assign <group-id|none> <note-id> [<note-id> ...]
  human-review notes review-groups    List cross-project Review groups
  human-review notes review-group-submit <name> <text> --project <scope> [--project <scope> ...] --operation-id <uuid>
  human-review notes review-group-create <name> <note-or-submission-id> [<id> ...]
  human-review notes review-group-assign <group-id|none> <note-or-submission-id> [<id> ...]
  human-review notes review-group-rename <id> <name>
  human-review notes review-group-remove <id>
  human-review notes review-group-withdraw <submission-id> <revision> --operation-id <uuid> --scope <project>
  human-review notes attention <id> <type|none>  Update the Needs you flag
  human-review notes attach <file>    Register a project artifact
      --note <id> | --report <id> | --handoff <id>  Attach to an existing record
  human-review notes edit <id> <text> Update existing note text
  human-review notes report <id>      Report a tool failure to its owning project
      --to <project-path> --expected <text> --actual <text> --steps <text>
  human-review notes list             Read saved notes (JSON)
  human-review notes reports          Read the project's incoming issue inbox
  human-review notes promote <id>     Move an inbox report into project notes
  human-review notes done <id>        Mark a processed note complete
  human-review notes reopen <id>      Return a completed note to pending
  human-review notes delete <id>      Permanently delete a note
  human-review notes inbox            Read handoffs explicitly sent by the user
  human-review notes poll             Wait for a sent handoff (opt-in)
      --timeout <secs>              Limit handoff polling duration
  human-review notes ack <id>         Acknowledge receipt, without executing notes
      --scope <workspace>          Override the default notebook
                                  Default: HUMAN_REVIEW_DEFAULT_SCOPE, Git root, then current directory
  human-review setup                  Teach Claude Code / Codex how to use human-review
  human-review setup --global         ...for every project, not just this one

Everything runs locally. No account, no cloud, no database.
`;

// --------------------------------------------------------------- server glue

function readServerRecord() {
  try {
    return JSON.parse(fs.readFileSync(serverPath(), "utf8"));
  } catch {
    return null;
  }
}

function request(server, options, body) {
  const port = typeof server === "number" ? server : server.port;
  const token = typeof server === "number" ? "" : server.token || "";
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        ...options,
        headers: { ...(token ? { "x-human-review-token": token } : {}), ...options.headers },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode, raw }));
      }
    );
    req.on("error", reject);
    if (options.timeout) req.setTimeout(options.timeout, () => req.destroy(new Error("timeout")));
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

async function alive(port) {
  try {
    const res = await request(port, { method: "GET", path: "/health", timeout: 1200 });
    return res.status === 200;
  } catch {
    return false;
  }
}

async function ensureServer() {
  ensureStateDir();
  const saved = readServerRecord();
  if (saved?.protocol === SERVER_PROTOCOL && saved.port && (await alive(saved.port))) return saved;

  const child = spawn(process.execPath, [path.join(here, "server-entry.js")], {
    detached: true,
    stdio: "ignore",
  });
  child.unref();

  for (let attempt = 0; attempt < 60; attempt += 1) {
    await new Promise((r) => setTimeout(r, 100));
    const record = readServerRecord();
    // Same protocol gate as above: a still-running server from an older
    // version answers /health too, and must not be adopted here.
    if (record?.protocol === SERVER_PROTOCOL && record.port && (await alive(record.port))) return record;
  }
  throw new Error("Could not start the local human-review server.");
}

// ------------------------------------------------------------------ commands

async function openCommand(input) {
  const target = canonicalTarget(input);
  if (target.kind === "file" && !fs.existsSync(target.value)) {
    console.error(`File not found: ${target.value}`);
    process.exit(1);
  }
  const server = await ensureServer();
  const res = await request(server, { method: "POST", path: "/api/session", headers: { "content-type": "application/json" } }, { target: target.value });
  const body = JSON.parse(res.raw);
  if (res.status !== 200) {
    console.error(body.error || "Could not open that file.");
    process.exit(1);
  }
  const url = `http://127.0.0.1:${server.port}${body.path}`;
  openBrowser(url);
  console.log(`Reviewing ${target.kind === "url" ? target.value : path.basename(target.value)}`);
  console.log(url);
  console.log(`\nWaiting for feedback? Run this in the background; it exits when the user hits Send:\n  human-review poll ${shellQuote(target.value)}`);
}

/**
 * One long-poll attempt. Resolves { kind: "data", raw } when the server
 * answers, or { kind: "timeout" } when the caller's deadline passes first.
 */
function pollOnce(server, target, ack, timeoutMs) {
  const query = `target=${encodeURIComponent(target)}${ack ? "&ack=1" : ""}`;
  return new Promise((resolve, reject) => {
    let done = false;
    const settle = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(value);
    };
    const req = http.request(
      {
        host: "127.0.0.1",
        port: server.port,
        method: "GET",
        path: `/api/poll?${query}`,
        headers: { "x-human-review-token": server.token || "" },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => settle(resolve, { kind: "data", raw: raw.trim() }));
        res.on("error", (err) => settle(reject, err));
        // The server went away mid-wait: the socket closes without an 'end'.
        // Left unhandled, the promise never settles and Node exits the
        // process as soon as the loop drains — with the agent still asleep.
        res.on("close", () => settle(reject, new Error("server connection closed")));
      }
    );
    const timer = timeoutMs
      ? setTimeout(() => {
          settle(resolve, { kind: "timeout" });
          req.destroy();
        }, timeoutMs)
      : null;
    req.on("error", (err) => settle(reject, err));
    req.end();
  });
}

/**
 * The consumer is an agent reading a pipe. process.exit() does not wait for
 * pending stdout writes, so a large payload could arrive truncated — always
 * wait for the write to hand off before returning.
 */
function writeStdout(text) {
  return new Promise((resolve) => process.stdout.write(text, resolve));
}

/** An open-ended wait still ends eventually: a forgotten tab must not pin a process for days. */
const MAX_OPEN_WAIT_MS = 12 * 60 * 60 * 1000;

function printTimeout(waitedSecs, { capped = false } = {}) {
  const payload = {
    status: "timeout",
    waited_seconds: waitedSecs,
    next_step: capped
      ? "Nothing arrived in 12 hours. Run `human-review status <target>`: if the review is still open, start the same background poll again; otherwise stop."
      : "No feedback yet. Run the same poll command again to keep waiting, or `human-review status <target>` to check without blocking.",
  };
  return writeStdout(`${JSON.stringify(payload, null, 2)}\n`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Without --timeout this is an open-ended wait: the agent parks this process
 * in the background and is woken only when it exits, which should happen
 * when the user hits Send or closes the review — never because the detached
 * server went away underneath it (a newer CLI replaced it, or the machine
 * slept). So a lost connection reconnects, restarting the server if needed,
 * instead of giving up. A poll with a deadline keeps the old bounded retries.
 */
async function pollCommand(input, { ack = false, timeoutSecs = 0 } = {}) {
  const target = canonicalTarget(input).value;
  let server = await ensureServer();

  const label = /^https?:\/\//i.test(target) ? target : path.basename(target);
  process.stderr.write(`Waiting for feedback on ${label} — comment in the browser, then hit Send.\n`);

  const bounded = timeoutSecs > 0;
  const started = Date.now();
  const deadline = bounded ? started + timeoutSecs * 1000 : started + MAX_OPEN_WAIT_MS;
  const timedOut = () => printTimeout(bounded ? timeoutSecs : Math.round((Date.now() - started) / 1000), { capped: !bounded });
  // The ack rides on the first request that actually reaches the server.
  let ackPending = ack;
  let failures = 0;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return timedOut();
    let result;
    try {
      result = await pollOnce(server, target, ackPending, remaining);
    } catch (err) {
      failures += 1;
      if (bounded && failures >= 3) break;
      process.stderr.write(`Lost the connection (${err.message}); reconnecting.\n`);
      // Long enough for a replacement server to announce itself first, so
      // this does not race it by spawning a second one.
      await sleep(Math.min(3000 * failures, 10000));
      server = await ensureServer();
      continue;
    }
    ackPending = false;
    if (result.kind === "timeout") return timedOut();
    if (result.raw) {
      try {
        const batch = JSON.parse(result.raw);
        await writeStdout(`${JSON.stringify(batch, null, 2)}\n`);
        return;
      } catch {
        process.stderr.write("Unexpected response from the human-review server; retrying.\n");
      }
    }
    // An empty or garbled answer means the server closed the request without
    // a batch; wait a beat so a misbehaving server cannot spin this loop.
    failures += 1;
    if (bounded && failures >= 3) break;
    await sleep(500);
  }
  process.stderr.write("Gave up waiting for feedback.\n");
  process.exit(1);
}

/**
 * Instant answer, no blocking. Asks the running server when there is one;
 * otherwise reads the persisted state directly, so a dead server still
 * reports feedback that is waiting for a fresh poll.
 */
async function statusCommand(input) {
  const target = canonicalTarget(input).value;
  const saved = readServerRecord();
  if (saved?.protocol === SERVER_PROTOCOL && saved.port && (await alive(saved.port))) {
    const res = await request(saved, { method: "GET", path: `/api/status?target=${encodeURIComponent(target)}` });
    if (res.status === 200) {
      process.stdout.write(`${JSON.stringify(JSON.parse(res.raw), null, 2)}\n`);
      return;
    }
  }

  let data = { pages: {}, batches: {} };
  try {
    data = JSON.parse(fs.readFileSync(statePath(), "utf8"));
  } catch {
    // No state yet: everything below reads as empty.
  }
  const key = targetKey(target);
  const pending = (data.batches || {})[key];
  const page = (data.pages || {})[key];
  const payload = {
    status: pending ? "feedback-waiting" : "idle",
    feedback_waiting: !!pending,
    agent_listening: false,
    server_running: false,
    unsent: {
      comments: page ? page.comments.length : 0,
      edits: page ? page.edits.length : 0,
    },
  };
  process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

// --------------------------------------------------------------- notepad CLI

function parseNotesArgs(args) {
  const action = args[0] || "open";
  const values = [];
  let explicitScope;
  let timeoutSecs = null;
  let attention;
  let artifactSource;
  let groupId;
  let operationId;
  const projects = [];
  const report = {};
  const reportOptions = {
    "--to": "destination", "--expected": "expected", "--actual": "actual", "--steps": "steps",
  };
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--scope") {
      const value = args[++index];
      if (!value || value.startsWith("--")) throw new Error("--scope requires a value.");
      explicitScope = value;
    } else if (arg === "--project" || arg === "--operation-id") {
      const value = args[++index];
      if (!value || value.startsWith("--") || (arg === "--project" ? action !== "review-group-submit" : !["review-group-submit", "review-group-withdraw"].includes(action) || operationId)) throw new Error("Invalid " + arg + " for Review grouping.");
      if (arg === "--project") projects.push(value); else operationId = value;
    } else if (arg === "--group") {
      groupId = args[++index];
      if (action !== "add" || !groupId || groupId.startsWith("--")) throw new Error("--group requires an existing group ID with notes add.");
    } else if (arg === "--attention") {
      attention = args[++index];
      if (action !== "add" || !["approval", "question", "decision"].includes(attention)) throw new Error("--attention requires approval, question, or decision with notes add.");
    } else if (["--note","--report","--handoff"].includes(arg)) {
      const id = args[++index];
      if (action !== "attach" || artifactSource || !id || id.startsWith("--")) throw new Error("Specify one existing source with notes attach.");
      artifactSource = { type: arg.slice(2), id };
    } else if (arg === "--timeout") {
      timeoutSecs = Number(args[++index]);
    } else if (Object.hasOwn(reportOptions, arg)) {
      const value = args[++index];
      if (action !== "report" || !value || value.startsWith("--")) {
        throw new Error(arg + " requires a value with notes report.");
      }
      report[reportOptions[arg]] = value;
    } else if (arg.startsWith("--")) {
      throw new Error("Unknown notes option: " + arg);
    } else {
      values.push(arg);
    }
  }
  if (!["status", "open", "widget", "submissions", "message", "conversations", "revise-message", "revise", "add", "attach", "edit", "attention", "groups", "group-create", "group-rename", "group-remove", "group-assign", "review-groups", "review-group-submit", "review-group-create", "review-group-assign", "review-group-rename", "review-group-remove", "review-group-withdraw", "report", "reports", "promote", "list", "done", "reopen", "delete", "inbox", "poll", "ack"].includes(action)) {
    throw new Error("Unknown notes command: " + action);
  }
  if ((action === "review-groups" && values.length) ||
      (action === "review-group-submit" && (values.length !== 2 || !projects.length || !operationId)) ||
      (["review-group-create", "review-group-assign"].includes(action) && values.length < 2) ||
      (action === "review-group-rename" && values.length !== 2) ||
      (action === "review-group-remove" && values.length !== 1) ||
      (action === "review-group-withdraw" && (values.length !== 2 || !operationId || !explicitScope || !/^[1-4]$/.test(values[1])))) {
    throw new Error("Invalid Review group arguments. See human-review --help.");
  }
  if ((action === "group-create" && values.length < 1) ||
      (action === "group-remove" && values.length !== 1) ||
      (action === "group-rename" && values.length !== 2) ||
      (action === "group-assign" && values.length < 2)) {
    throw new Error("Invalid group arguments. See human-review --help.");
  }
  if (action === "attach" && values.length !== 1) throw new Error("Usage: human-review notes attach <file> [--note <id>|--report <id>|--handoff <id>] [--scope <workspace>]");
  if (action === "add" && values.length !== 1) throw new Error("Usage: human-review notes add <text> [--scope <workspace>]");
  if (action === "attention" && (values.length !== 2 || !["approval", "question", "decision", "none"].includes(values[1]))) throw new Error("Usage: human-review notes attention <id> <approval|question|decision|none>");
  if (action === "message" && values.length !== 1) throw new Error("Usage: human-review notes message <file.json> [--scope <workspace>]");
  if (["revise", "revise-message"].includes(action) && (values.length !== 3 || !/^[1-4]$/.test(values[1]))) throw new Error("Usage: human-review notes revise <id> <revision> <text> [--scope <workspace>]");
  if (action === "edit" && values.length !== 2) {
    throw new Error("Usage: human-review notes edit <id> <text> [--scope <workspace>]");
  }
  if (action === "report" && (values.length !== 1 ||
      ["destination", "expected", "actual", "steps"].some(field => !report[field]?.trim()))) {
    throw new Error("Usage: human-review notes report <id> --to <project-path> --expected <text> --actual <text> --steps <text> [--scope <workspace>]");
  }
  if (["done", "reopen", "delete", "ack", "promote"].includes(action) && values.length !== 1) {
    throw new Error("Usage: human-review notes " + action + " <id> [--scope <workspace>]");
  }
  if (["status", "open", "widget", "submissions", "conversations", "list", "groups", "reports", "inbox", "poll"].includes(action) && values.length) {
    throw new Error("Unexpected notes argument: " + values[0]);
  }
  if (timeoutSecs !== null && (action !== "poll" || !Number.isFinite(timeoutSecs) || timeoutSecs <= 0)) {
    throw new Error("--timeout requires a positive number and is only available with notes poll.");
  }
  return { action, scope: resolveNotesScope({ explicitScope }), value: values[0], editText: values[1], report, timeoutSecs, attention, artifactSource, groupId, values, operationId, projects };
}

/** The agent opts into listening. No incoming handoff automatically starts a task. */
async function pollNotes(scope, timeoutSecs) {
  const started = Date.now();
  const deadline = started + (timeoutSecs === null ? MAX_OPEN_WAIT_MS : timeoutSecs * 1000);
  let server = await ensureServer();
  while (Date.now() < deadline) {
    const wait = Math.max(1, Math.min(25000, Math.round(deadline - Date.now())));
    const route = "/api/notepad/poll?scope=" + encodeURIComponent(scope) + "&timeout=" + wait;
    try {
      const response = await request(server, { method: "GET", path: route, timeout: wait + 3000 });
      if (response.status !== 200) throw new Error("Notepad poll failed (" + response.status + ").");
      const data = JSON.parse(response.raw);
      if (data.handoff) {
        await writeStdout(JSON.stringify(data, null, 2) + "\n");
        return;
      }
      if (data.status === "timeout") continue;
      if (data.status === "superseded" || data.status === "deleted") {
        await writeStdout(JSON.stringify(data, null, 2) + "\n");
        return;
      }
      throw new Error("Unexpected notepad polling response.");
    } catch (error) {
      process.stderr.write("Notepad connection lost (" + error.message + "); reconnecting.\n");
      await sleep(350);
      server = await ensureServer();
    }
  }
  await writeStdout(JSON.stringify({ status: "timeout", waited_seconds: (Date.now() - started) / 1000 }, null, 2) + "\n");
}

async function notesCommand(args) {
  const { action, scope, value, editText, report, timeoutSecs, attention, artifactSource, groupId, values, operationId, projects } = parseNotesArgs(args);
  if (action === "status") {
    const server = readServerRecord();
    let state = { open: false, opening: false, scopes: [] };
    if (server && await alive(server.port)) {
      if (server.protocol !== SERVER_PROTOCOL) {
        throw new Error("The running Human Review server is outdated; cannot verify existing HUD windows. Check the browser before opening another.");
      }
      const response = await request(server, { method: "GET", path: "/api/notepad/window/status" });
      if (response.status !== 200) throw new Error("Could not check the Notepad window.");
      state = JSON.parse(response.raw);
    }
    process.stdout.write(JSON.stringify(state, null, 2) + "\n");
    return;
  }
  if (action === "poll") return pollNotes(scope, timeoutSecs);
  const server = await ensureServer();
  if (action === "widget") {
    await launchWidget(scope);
    process.stdout.write("Windows review widget launched.\n");
    return;
  }
  const query = "?scope=" + encodeURIComponent(scope);
  let method = "GET";
  let route = "/api/notepad" + query;
  let body;
  if (action === "open") route = "/api/notepad/open" + query;
  else if (action === "submissions") route = "/api/notepad/admission";
  else if (action === "conversations") route = "/api/notepad/conversations" + query;
  else if (action === "message") {
    method = "POST"; route = "/api/notepad/conversations" + query;
    body = JSON.parse(fs.readFileSync(path.resolve(value), "utf8"));
  }
  else if (action === "groups") route = "/api/notepad/groups" + query;
  else if (action === "review-groups") route = "/api/notepad/admission/agent-groups";
  else if (action.startsWith("review-group-")) {
    route = "/api/notepad/admission/agent-groups";
    const operation = action.slice(13);
    if (operation === "submit") {
      method = "POST"; body = { name: value, text: editText, scopes: projects, operationId };
    } else if (operation === "withdraw") {
      method = "POST"; route += "/withdraw"; body = { operationId, submissionId: value, revision: Number(editText), scope };
    } else {
      method = "PATCH";
      body = { action: operation === "assign" && value === "none" ? "ungroup" : operation };
      if (operation === "create") { body.name = value; body.submissionIds = values.slice(1); }
      else {
        body.groupId = value;
        if (operation === "assign") body.submissionIds = values.slice(1);
        if (operation === "rename") body.name = editText;
      }
    }
  }
  else if (action.startsWith("group-")) {
    method = "POST";
    route = "/api/notepad/groups" + query;
    const operation = action.slice(6);
    body = { action: operation };
    if (operation === "create") {
      body.name = value;
      if (values.length > 1) { body.action = "assign"; body.noteIds = values.slice(1); }
    }
    else {
      body.groupId = operation === "assign" && value === "none" ? null : value;
      if (operation === "rename") body.name = editText;
      if (operation === "assign") body.noteIds = values.slice(1);
    }
  }
  else if (action === "inbox") route = "/api/notepad/inbox" + query;
  else if (action === "reports") route = "/api/notepad/reports" + query;
  else if (action === "promote") {
    method = "POST";
    route = "/api/notepad/reports/" + encodeURIComponent(value) + "/promote" + query;
  }
  else if (["revise", "revise-message"].includes(action)) {
    method = "POST";
    route = "/api/notepad/admission/" + encodeURIComponent(value) + "/revise" + query;
    body = { revision: Number(editText), ...(action === "revise-message" ? { message: JSON.parse(fs.readFileSync(path.resolve(values[2]), "utf8")) } : { text: values[2] }) };
  } else if (action === "add") {
    method = "POST";
    body = { text: value, author: "agent", ...(attention ? { attention } : {}), ...(groupId ? { groupId } : {}) };
  } else if (action === "attach") {
    method = "POST";
    route = "/api/notepad/artifacts";
    body = { owner: scope, file: path.resolve(value), ...(artifactSource ? { source: artifactSource } : {}) };
  } else if (action === "report") {
    method = "POST";
    route = "/api/notepad/report" + query;
    body = { noteId: value, ...report };
  } else if (action === "attention") {
    method = "PATCH";
    route = "/api/notepad/" + encodeURIComponent(value) + query;
    body = { attention: editText === "none" ? null : editText };
  } else if (action === "done" || action === "reopen" || action === "edit") {
    method = "PATCH";
    route = "/api/notepad/" + encodeURIComponent(value) + query;
    body = action === "edit" ? { text: editText }
      : { status: action === "done" ? "done" : "pending" };
  } else if (action === "delete") {
    method = "DELETE";
    route = "/api/notepad/" + encodeURIComponent(value) + query;
  } else if (action === "ack") {
    method = "POST";
    route = "/api/notepad/ack" + query;
    body = { handoffId: value };
  }
  const result = await request(server, {
    method, path: route,
    ...(body ? { headers: { "content-type": "application/json" } } : {}),
  }, body);
  let payload;
  try { payload = JSON.parse(result.raw); }
  catch { throw new Error("Notepad server returned HTTP " + result.status + "."); }
  if (result.status < 200 || result.status >= 300) {
    throw new Error(payload.error || "Notepad request failed (" + result.status + ").");
  }
  if (action === "open") {
    const destination = new URL(payload.path, "http://127.0.0.1:" + server.port);
    if (destination.searchParams.get("route") === "workspace") destination.searchParams.set("route", "notepad");
    const url = destination.href;
    const activation = await request(server, {
      method: "POST", path: "/api/notepad/window/activate" + query,
    });
    if (activation.status !== 200) throw new Error("Could not activate the Notepad window.");
    const { action } = JSON.parse(activation.raw);
    if (action === "launch") openBrowser(url);
    else if (!["reused", "opening"].includes(action)) throw new Error("Unexpected Notepad window state.");
    const label = action === "reused" ? "Reusing Notepad: "
      : action === "opening" ? "Notepad opening: " : "Notepad: ";
    process.stdout.write(label + url + "\n");
  } else {
    const output = ["groups", "review-groups"].includes(action) ? payload.groups
      : action.startsWith("review-group-") ? payload.receipt || payload
      : action.startsWith("group-") ? payload
      : action === "conversations" ? payload.threads
      : action === "submissions" ? payload.submissions.filter(item => item.scope === scope || item.sourceScope === scope)
      : action === "list" ? payload.notes
      : action === "reports" ? payload.reports
      : action === "inbox" ? payload.handoffs
      : action === "delete" ? payload
      : action === "ack" ? payload.handoff
      : action === "attach" ? payload.artifact
      : action === "report" ? payload.submission || payload.report
      : payload.submission || payload.note;
    process.stdout.write(JSON.stringify(output, null, 2) + "\n");
  }
}

// ---------------------------------------------------------------------- main

const argv = process.argv.slice(2);

if (argv.length === 0 || argv[0] === "--help" || argv[0] === "-h" || argv[0] === "help") {
  console.log(HELP);
  process.exit(0);
}

if (argv[0] === "--version" || argv[0] === "-v") {
  console.log(pkg.version);
  process.exit(0);
}

process.on("SIGINT", () => {
  process.stderr.write("\nStopped waiting. Your feedback is safe — run the same command again to pick it up.\n");
  process.exit(130);
});

function parsePollArgs(rest) {
  const parsed = { file: "", ack: false, timeoutSecs: 0 };
  let sawTimeout = false;
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === "--ack") parsed.ack = true;
    else if (arg === "--timeout") {
      sawTimeout = true;
      parsed.timeoutSecs = Number(rest[(i += 1)]);
    } else if (arg.startsWith("--timeout=")) {
      sawTimeout = true;
      parsed.timeoutSecs = Number(arg.slice("--timeout=".length));
    } else if (!arg.startsWith("-") && !parsed.file) parsed.file = arg;
  }
  // A malformed value must fail loudly — NaN or 0 silently waiting forever is
  // the exact hang the flag exists to prevent.
  if (sawTimeout && (!Number.isFinite(parsed.timeoutSecs) || parsed.timeoutSecs <= 0)) {
    throw new Error("--timeout wants a number of seconds, e.g. --timeout 300");
  }
  return parsed;
}

try {
  if (argv[0] === "notes") {
    await notesCommand(argv.slice(1));
  } else if (argv[0] === "poll") {
    const { file, ack, timeoutSecs } = parsePollArgs(argv.slice(1));
    if (!file) throw new Error("Usage: human-review poll <file-or-localhost-url> [--ack] [--timeout <secs>]");
    await pollCommand(file, { ack, timeoutSecs });
  } else if (argv[0] === "status") {
    const file = argv.find((a, i) => i > 0 && !a.startsWith("-"));
    if (!file) throw new Error("Usage: human-review status <file-or-localhost-url>");
    await statusCommand(file);
  } else if (argv[0] === "setup") {
    const isGlobal = argv.includes("--global") || argv.includes("-g");
    installSkills(process.cwd(), { global: isGlobal }).forEach((line) => console.log(line));
  } else {
    await openCommand(argv[0]);
  }
} catch (err) {
  console.error(err.message || String(err));
  process.exit(1);
}

// A finished command must never linger on stray handles (keep-alive sockets
// from health checks, for one) — on Windows that hangs the calling shell.
process.exit(0);
