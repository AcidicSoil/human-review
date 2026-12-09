import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const plateHere = path.join(here, "plate-review");
const loaHere = path.join(here, "loa-review");
const checklistHere = path.join(here, "checklist-review");

/**
 * Teach agents the command that will actually work here. A global install or
 * `npm link` puts `human-review` on PATH; otherwise fall back to npx, which only
 * resolves once the package is published.
 *
 * The probe has to discount its own runner. `npx -y human-review setup --global`
 * puts this package on PATH for the length of that one command, and running
 * setup inside a project that depends on human-review puts that project's
 * `node_modules/.bin` there too. Either way a naive `which` succeeds and setup
 * writes a bare `human-review` into a SKILL.md that is meant to work from any
 * directory. The entry drops off PATH as soon as the runner exits, or stops
 * resolving as soon as the agent runs from somewhere else.
 */
export function invocation(run = spawnSync) {
  const probe = process.platform === "win32" ? "where" : "which";
  const found = run(probe, ["human-review"], { encoding: "utf8", windowsHide: true });
  const resolved = found.status === 0 ? found.stdout.trim().split(/\r?\n/)[0].trim() : "";
  return resolved && !isTransientBin(resolved) ? "human-review" : "npx -y human-review";
}

/**
 * True for a bin that exists only for one command or only inside one project.
 * Every transient channel routes through a `node_modules` directory: `npx`,
 * `pnpm dlx`, `yarn dlx`, `bunx`, and a plain project-local dependency. npm's
 * npx cache additionally sits under `_npx`, which is worth keeping as its own
 * check because npm may relocate the bin inside it. Durable installs resolve
 * through a bin directory with neither segment: `npm i -g`, `npm link`, volta,
 * nvm, asdf, and the pnpm and yarn globals.
 *
 * A durable path that happens to contain either segment degrades to the npx
 * form, which always works, so the failure direction here is cosmetic.
 */
export function isTransientBin(binPath) {
  const segments = binPath.split(/[\\/]/);
  return segments.includes("_npx") || segments.includes("node_modules");
}

export function shellQuote(arg) {
  const text = String(arg);
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `"${text.replaceAll('"', '\\"')}"`;
}

export const readSkill = () => fs.readFileSync(path.join(here, "SKILL.md"), "utf8");

const skillsRoot = path.join(here, "..", "skills");

function copySkillFiles(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      copySkillFiles(path.join(source, entry.name), path.join(destination, entry.name));
    } else if (entry.isFile()) {
      fs.copyFileSync(path.join(source, entry.name), path.join(destination, entry.name));
    }
  }
}

function installFocusedSkills(base) {
  const installed = [];
  for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "human-review") continue;
    const source = path.join(skillsRoot, entry.name);
    if (!fs.existsSync(path.join(source, "SKILL.md"))) continue;
    copySkillFiles(source, path.join(base, "skills", entry.name));
    installed.push(entry.name);
  }
  return installed;
}

function installReviewHostRuntime(skillDir) {
  fs.copyFileSync(path.join(here, "review-shared/review-theme.js"), path.join(skillDir, "review-theme.mjs"));
  fs.copyFileSync(path.join(here, "review-shared/review-theme.css"), path.join(skillDir, "review-theme.css"));
  fs.copyFileSync(path.join(here, "review-shared/review-host.js"), path.join(skillDir, "review-host.mjs"));
  fs.copyFileSync(path.join(here, "review-shared/browser-open.js"), path.join(skillDir, "browser-open.mjs"));
}

function bundleSharedImports(source) {
  return source
    .replaceAll('from "../review-shared/review-theme.js"', 'from "./review-theme.mjs"')
    .replaceAll('from "../review-shared/review-host.js"', 'from "./review-host.mjs"')
    .replaceAll('from "../review-shared/browser-open.js"', 'from "./browser-open.mjs"');
}

function installRunner(skillDir, name, generator) {
  const file = path.join(skillDir, name);
  fs.writeFileSync(file, `#!/usr/bin/env node\nimport { runCli } from "./${generator}";\nrunCli().then(code => { process.exitCode = code; }).catch(error => { console.error(error.message || error); process.exitCode = 1; });\n`);
  return file;
}

export function installPlanRuntime(skillDir) {
  fs.mkdirSync(skillDir, { recursive: true });

  installReviewHostRuntime(skillDir);
  fs.writeFileSync(path.join(skillDir, "generator.mjs"),
    bundleSharedImports(fs.readFileSync(path.join(plateHere, "generator.js"), "utf8")));
  fs.copyFileSync(path.join(plateHere, "fallback-client.js"), path.join(skillDir, "fallback-client.js"));
  fs.copyFileSync(path.join(plateHere, "artifact-tools.js"), path.join(skillDir, "artifact-tools.js"));

  const prebuilt = path.join(plateHere, "client.bundle.js");
  const installedBundle = path.join(skillDir, "client.bundle.js");
  if (fs.existsSync(prebuilt)) fs.copyFileSync(prebuilt, installedBundle);
  else if (fs.existsSync(installedBundle)) fs.unlinkSync(installedBundle);

  return installRunner(skillDir, "human-review-plan.mjs", "generator.mjs");
}

export function installLoaRuntime(skillDir) {
  fs.mkdirSync(skillDir, { recursive: true });
  installReviewHostRuntime(skillDir);
  const generator = bundleSharedImports(fs.readFileSync(path.join(loaHere, "generator.js"), "utf8")
    .replaceAll("from \"./runtime.js\"", "from \"./loa-client.js\"")
    .replaceAll("from \"./catalog.js\"", "from \"./codex-catalog.mjs\"")
    .replaceAll("from \"./resource-manifest.js\"", "from \"./resource-manifest.mjs\""));
  fs.writeFileSync(path.join(skillDir, "loa-generator.mjs"), generator);
  fs.copyFileSync(path.join(loaHere, "runtime.js"), path.join(skillDir, "loa-client.js"));
  fs.copyFileSync(path.join(loaHere, "catalog.js"), path.join(skillDir, "codex-catalog.mjs"));
  fs.copyFileSync(path.join(loaHere, "resource-manifest.js"), path.join(skillDir, "resource-manifest.mjs"));
  return installRunner(skillDir, "human-review-loa.mjs", "loa-generator.mjs");
}

export function installChecklistRuntime(skillDir) {
  fs.mkdirSync(skillDir, { recursive: true });
  installReviewHostRuntime(skillDir);
  fs.writeFileSync(path.join(skillDir, "checklist-generator.mjs"),
    bundleSharedImports(fs.readFileSync(path.join(checklistHere, "generator.js"), "utf8")));
  return installRunner(skillDir, "human-review-checklist.mjs", "checklist-generator.mjs");
}

export const skillFor = (cmd, planCmd, loaCmd = "human-review-loa", checklistCmd = "human-review-checklist") => readSkill()
  .replaceAll("npx -y human-review", cmd)
  .replaceAll("human-review-plan path/to/plan.md", `${planCmd} path/to/plan.md`)
  .replaceAll("human-review-loa path/to/loa.json", `${loaCmd} path/to/loa.json`)
  .replaceAll("human-review-checklist path/to/options.json", `${checklistCmd} path/to/options.json`);

const CODEX_BLOCK = `
## Reviewing files and localhost pages with human-review

After writing an HTML or Markdown file the user will read, open it for them with
\`npx -y human-review <file.html>\`. For a locally running web page, open the real
route with \`npx -y human-review http://localhost:3000/path\` instead of recreating
it as a static file. Then run
\`npx -y human-review poll <target>\` in the foreground, inside your active
turn, and stay on it until it prints \`{"status":"feedback"}\` or
\`{"status":"closed"}\`. Do not detach it or start it as a background
session: nothing wakes you when a detached command finishes. While the review
is active, answer any incoming user message as commentary and immediately
resume the foreground poll in the same turn; do not send a final response
until the poll returns feedback or closed, because a final response ends the
turn and kills the wait. If your shell tool caps command duration, pass
\`--timeout\` a little under the cap and run bounded polls back to back in
the same active turn. Apply the batch, then run the poll again with
\`--ack\`. This is reliable only while the turn stays active: a turn that
already ended is not woken by Send, and the user has to message you, after
which \`status\` and \`poll\` pick the batch up.
\`{"status":"closed"}\` means the review is over (ended, tab closed, or none
open); do not poll again, and if its \`unsent\` counts are not zero, tell the user
in one line. \`{"status":"superseded"}\` means a newer poll of yours owns the
wait; stop this one silently. \`npx -y human-review status <target>\` reports
instantly whether feedback is already waiting, without blocking.

Only after the human-review-notepad admission gate passes, submit an
unfinished user obligation with its title, Requested, Remaining, Next and
Evidence fields. A submission ID is not a published note ID. Use
\`npx -y human-review notes add "<title, Requested, Remaining, Next, Evidence>" --scope /repo\`, or revise existing work with
\`npx -y human-review notes edit <id> "revised text"\`. The HUD uses a cross-project master-detail list and record inspector.
Select a record to inspect Markdown, status and actions. Project filters and
search do not clear hidden selections. The sidebar includes Activity,
Notepad, Needs you, Issue Inbox, Tasks, Reports, Handoffs, Reviews, Artifacts
and Settings. Copy ID or Ref for the full UUID and scope. Edits preserve
record identity and sent handoffs. Settings holds display preferences.
Use Needs you for eligible blocked obligations with
\`notes attention <id> <approval|question|decision> --scope /repo\`;
clear with \`notes attention <id> none --scope /repo\`.
Organize related eligible notes in project-scoped Groups:
\`notes groups --scope /repo\`, \`notes group-create <name> [<note-id> ...]\`,
\`notes group-assign <group-id|none> <note-id> [<note-id> ...]\`.
New notes accept \`--group <group-id>\`. Rename with \`notes group-rename\`;
remove only with authorization using \`notes group-remove <group-id>\`, which
ungroups notes without deleting them. Use explicit owner scope; membership
does not change task status, delivery or ownership. For cross-project Review groups,
use \`notes review-group-submit <name> <text> --project /repo/a --project /repo/b --operation-id <uuid>\`.
Reuse the operation ID for retries. Use \`notes review-groups\` and
\`notes review-group-assign\` for existing notes or proposals; human approval remains required.
Register relevant evidence in Artifacts with
\`notes attach <file> --scope /repo\`, optionally with
\`--note <id>\`, \`--report <id>\` or \`--handoff <id>\`.
These are live file references. Pins, archives and gallery comments do not
send feedback or complete notes. Use the native editor for annotations and Send.
Open the HUD with \`npx -y human-review notes open\`.
Notes default to the Git repository root,
or the current directory outside Git. \`HUMAN_REVIEW_DEFAULT_SCOPE\` selects a
fixed default, and \`--scope <workspace>\` overrides it for one command.
At session start, run \`npx -y human-review notes status\` before opening
anything. Status is read-only: if \`open: true\`, reuse the existing HUD via
\`notes open --scope /project/path\` to focus/switch it without spawning another
window; if \`opening: true\`, recheck status while another launch is reserved.
Only open the first HUD if neither is true. If status cannot verify an older
running server, check the browser HUD before opening. Never manually open
another HUD URL or window. **Inbox-first, before new project work:** Verify
the actual owning Git root. Run \`notes reports --scope /repo\` for incoming
issues and \`notes inbox --scope /repo\` for user-sent handoffs, then
\`notes list --scope /repo\` for promoted reports and unfinished notes. Resolve
eligible, authorized pending owner reports within the current assignment: reproduce,
repair, test, then \`notes done <report-id> --scope /repo\` only after verifying.
Keep blocked reports pending with specific findings and recheck at checkpoints.
Acknowledge handoff receipt with \`notes ack\`; act only on authorized handoffs.
The HUD project dropdown
switches existing notebooks in one window. To move notes, the user checks
selected notes and presses Move, or presses Move all for the entire notebook
including completed and filtered notes. Both require choosing an existing
destination and confirming Move here. Empty notebooks remain available after
moves; no new destination notebooks are created. Prior handoffs stay in their
original notebook; moves do not notify agents.
Apply the installed human-review-notepad skill's mandatory admission gate
before agent-created notes, reports, promotions or handoffs: only unfinished
user-requested work and necessary unresolved blockers qualify. No speculative
tasks, observations, completed work or progress logs. Deduplicate first.
Only report reproducible tool failures still blocking an unfinished user
request; update the existing eligible note in the **calling project's** notebook.
Identify the actual tool-owning repository path, then report the source note
using \`notes report <source-id> --scope /calling/project --to /tool/repo
--expected "Expected" --actual "Failure" --steps "Commands attempted"\`.
The HUD picker searches project names/full paths and accepts existing
absolute directories without notebooks. Never invent failure details or
expose secrets. Incoming reports appear in the tool's separate **Issue Inbox**,
queried with \`notes reports --scope /tool/repo\`; \`notes inbox\` remains for
sent handoffs. Agents or users can use **Move to Notes** or
\`notes promote <report-id> --scope /tool/repo\` without changing the ID or
source link. Cards render sanitized Markdown and readable From/Pending badges.
Owners mark the report done only after testing; the source agent then verifies
the original workflow before completing its own note. Reopen regressions;
no automatic cross-project edits or handoffs. Follow the installed
\`human-review-notepad\` skill for the full workflow.
Deleting a complete notebook requires explicit user confirmation and never
touches project files. Check and maintain notes proactively, including
eligible unfinished user-requested work only. Mark verified work done with
\`notes done <id>\`; permanently delete only on an explicit request.
Read handoffs with \`notes inbox\`, and use bounded
\`notes poll --timeout 30\` when waiting for handoffs is useful. Call
\`notes ack <handoff-id>\` after reading; acknowledgement is not completion.
Unrelated or destructive tasks still require user direction.
Note polling is separate from ordinary Human Review polling.

For large plans, specs, or PRDs, generate an offline editable artifact with
\`__PLAN__ <source> <output.review.html>\`. For structured Lists of Actions and
plugin/skill catalogs, use \`__LOA__ <input.json> <output.loa.review.html>\`.
For checklists or multiple-choice questionnaires, use
\`__CHECKLIST__ <options.json> <output.checklist.review.html> --no-open\`.
A \`groups\` checklist uses independent checkboxes; a \`questions\` questionnaire
uses \`type: "single"\` radio options or \`type: "multiple"\` checkboxes per question.
Both use the ordinary feedback loop (not Notepad), with durable selection drafts and complete submitted snapshots.
Reviewers can add group or item comments using the existing feedback panel.
Ordinary Review supports element/text comments; Planning supports discussions;
LOA supports action comments. Keep annotation anchors alongside selected IDs.
Open it through \`human-review <artifact>\`, poll for feedback, then run
\`__CHECKLIST__ --extract <artifact>\` to read the complete snapshot, including \`items\`, \`revision\` and comments. Require \`submissionStatus: "submitted"\`; missing or incomplete data must never be interpreted as unchecked choices. The installed
generators work without network access at review time.

The batch groups feedback by page under \`pages\`, so fix every page listed. Items
under \`edits\` are changes the user already made: \`after\` is their exact wording,
so carry it across verbatim and never revert it — and if the HTML was generated
from MDX or Markdown, apply it to the source too. Markdown files open rendered
and are never written by human-review: apply their comments and edits to the
Markdown source, keeping its syntax. There is no reply channel; the user sees
your work when the page reloads. For a localhost page, direct edits and deletions
arrive with \`kind: "url"\`; find and update the matching MDX, TSX, template, or
component source. Never write the rendered HTTP response over project source.
A page with \`edits_saved: true\` already has those edits on disk: re-read the
file and make targeted changes only, never regenerate it from an older copy.
`;

const BLOCK_START = "<!-- human-review:start -->";
const BLOCK_END = "<!-- human-review:end -->";
/** The heading an older setup wrote, before the block carried markers. */
const LEGACY_HEADING = "## Reviewing files and localhost pages with human-review";

/**
 * Put the current Codex block into AGENTS.md, replacing whatever an earlier
 * setup left there. Instructions in this file used to be written once and
 * never touched again, so projects set up months ago kept telling Codex to
 * do things the tool no longer does. Marker comments make the block ours
 * to rewrite; a project that mentions human-review in its own words is left
 * alone.
 */
export function mergeAgentsBlock(existing, block) {
  const marked = `${BLOCK_START}\n${block.trim()}\n${BLOCK_END}\n`;
  if (!existing) return { text: marked, action: "created" };
  const start = existing.indexOf(BLOCK_START);
  const end = existing.indexOf(BLOCK_END, start === -1 ? 0 : start);
  if (start !== -1 && end !== -1) {
    const tail = existing.slice(end + BLOCK_END.length).replace(/^\n/, "");
    const text = `${existing.slice(0, start)}${marked}${tail}`;
    return { text, action: text === existing ? "current" : "updated" };
  }
  const head = existing.indexOf(LEGACY_HEADING);
  if (head !== -1) {
    const next = existing.indexOf("\n## ", head + LEGACY_HEADING.length);
    const stop = next === -1 ? existing.length : next + 1;
    return { text: `${existing.slice(0, head)}${marked}${existing.slice(stop)}`, action: "updated" };
  }
  if (existing.includes("human-review")) return { text: existing, action: "custom" };
  return { text: `${existing.trimEnd()}\n\n${marked}`, action: "updated" };
}

export function installSkills(cwd, { global: isGlobal = false, home = os.homedir() } = {}) {
  const done = [];
  const cmd = invocation();

  const skillRoots = isGlobal
    ? [
        ["Claude Code", path.join(home, ".claude")],
        ["Codex", path.join(home, ".codex")],
        ["Shared agents", path.join(home, ".agents")],
      ]
    : [["Claude Code", path.join(cwd, ".claude")]];

  let projectPlanCmd = "";
  let projectLoaCmd = "";
  let projectChecklistCmd = "";
  for (const [agent, base] of skillRoots) {
    const skillDir = path.join(base, "skills", "human-review");
    const skillFile = path.join(skillDir, "SKILL.md");
    const runnerFile = installPlanRuntime(skillDir);
    const loaRunnerFile = installLoaRuntime(skillDir);
    const checklistRunnerFile = installChecklistRuntime(skillDir);
    const planCmd = `node ${shellQuote(runnerFile)}`;
    const loaCmd = `node ${shellQuote(loaRunnerFile)}`;
    const checklistCmd = `node ${shellQuote(checklistRunnerFile)}`;
    if (!projectPlanCmd) projectPlanCmd = planCmd;
    if (!projectLoaCmd) projectLoaCmd = loaCmd;
    if (!projectChecklistCmd) projectChecklistCmd = checklistCmd;
    fs.writeFileSync(skillFile, skillFor(cmd, planCmd, loaCmd, checklistCmd));
    copySkillFiles(path.join(skillsRoot, "human-review", "agents"), path.join(skillDir, "agents"));
    const focused = installFocusedSkills(base);
    done.push(`${agent} skill  ${skillFile}${isGlobal ? "   (all projects)" : ""}`);
    done.push(`${agent} focused skills  ${focused.join(", ")}`);
    done.push(`${agent} plan runtime  ${runnerFile}`);
    done.push(`${agent} LOA runtime  ${loaRunnerFile}`);
    done.push(`${agent} checklist runtime  ${checklistRunnerFile}`);
  }

  if (!isGlobal) {
    const agents = path.join(cwd, "AGENTS.md");
    const existing = fs.existsSync(agents) ? fs.readFileSync(agents, "utf8") : "";
    const block = CODEX_BLOCK
      .replaceAll("npx -y human-review", cmd)
      .replaceAll("__PLAN__", projectPlanCmd)
      .replaceAll("__LOA__", projectLoaCmd)
      .replaceAll("__CHECKLIST__", projectChecklistCmd);
    const { text, action } = mergeAgentsBlock(existing, block);
    if (action === "custom") done.push("AGENTS.md mentions human-review in its own words — left it alone");
    else if (action === "current") done.push("AGENTS.md already current   (Codex)");
    else {
      fs.writeFileSync(agents, text);
      done.push(`${action === "created" ? "Created" : "Updated"} AGENTS.md   (Codex)`);
    }
  }

  done.push("", `Agents will be told to run: ${cmd}`);
  done.push(`Planning artifacts use: ${projectPlanCmd}`);
  done.push(`LOA artifacts use: ${projectLoaCmd}`);
  done.push(`Checklist artifacts use: ${projectChecklistCmd}`);
  if (cmd.startsWith("npx")) {
    done.push("Ordinary human-review commands still use npx until the package is installed or linked.");
    done.push("Planning artifact generation does not depend on that npx call after setup.");
  }
  done.push("Any other agent works too — see the JSON contract in the README.");
  return done;
}
