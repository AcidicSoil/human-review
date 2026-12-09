# Human Review

Edit HTML and Markdown files directly, leave comments like a Google Doc, and send all your feedback to your AI agent at once.

[Read the full launch post](https://creatoreconomy.so/p/use-my-human-review-skill-to-edit-html-markdown-visually)

![Human Review: cross-project Notepad with record details](design-ref/current/notepad.png)

[Original upstream launch demo](https://github.com/user-attachments/assets/7cab09c9-eaa0-4e8b-984d-2925e810b5c2)

This fork is maintained and distributed by **AcidicSoil**. The original Human Review project was created by Peter Yang; the upstream MIT copyright and license are preserved in [`LICENSE`](LICENSE).

## Problem

Giving AI feedback on files in chat is painful.

Sometimes you want to change one sentence yourself. Instead, you end up typing:

> In the third paragraph, change X to Y. Cut the third card because it repeats the first one. Also rewrite the CTA.

Then the agent changes the file and you have to check whether it understood every instruction. This gets even harder when you’re reviewing a long plan, Markdown document, landing page, or multi-page website.

## How to install /human-review

The easiest way to install the skill is to paste this into ChatGPT, Claude Code, Codex, or your favorite coding agent:

```text
Install the /human-review skill globally from https://github.com/AcidicSoil/human-review
```

You can also install it with `npx`:

```sh
npx -y human-review setup --global
```

Setup synchronizes **all seven Human Review skills** (Human Review, Ordinary Review,
Planning Review, LOA Review, Checklist Review, Notepad, and Host Workspace Operator) into Claude Code, Codex,
and shared agents when run with `--global`. It preserves existing skill-directory
symlinks and unrelated files, and refreshes each skill's agent metadata. The
umbrella Human Review skill also installs planning/LOA/checklist runtimes **inside its
skill directory**, not just `SKILL.md`. That local runtime includes the generator,
artifact navigation/export tools, a built-in editor fallback, and the prebuilt
Plate browser bundle when the package was built normally. Agents therefore do not
need to download Plate/React/esbuild later to create a planning artifact.

### ChatGPT/Codex plugin

This repository also contains a skills-only ChatGPT/Codex plugin. There are two different installation surfaces; use the one that matches where you want Human Review available.

For a **local Codex install**, add this repository as a marketplace and install Human Review:

```sh
codex plugin marketplace add AcidicSoil/human-review
codex plugin add human-review@human-review
```

For a local checkout, pass its absolute path to `codex plugin marketplace add` instead of `AcidicSoil/human-review`. If Codex still shows the old inventory after installation, refresh its plugin data or restart Codex.

For a **workspace-managed ChatGPT/Codex install**, a workspace owner or admin should open **Workspace settings → Plugins → Add → Import marketplace** and use:

- Source: `https://github.com/AcidicSoil/human-review`
- Path: leave blank; `.agents/plugins/marketplace.json` is already at the repository root
- Branch: leave blank to follow `main`, or pin a branch/tag/commit intentionally

After import, make **Human Review** available or installed for the intended roles. In Codex, open **Sources → Use plugins** and select Human Review. In ChatGPT, select or @-mention Human Review when that surface exposes the plugin.

### Use the plugin by skill

After selecting or @-mentioning **Human Review**, name the entry skill in the same request. You do not need to remember the underlying CLI commands.

```text
@Human Review — ordinary-review: Review ./prototype.html and apply my browser feedback.
@Human Review — planning-review: Turn docs/implementation-plan.md into an editable review artifact.
@Human Review — loa-review: Build a reviewable LOA for shipping the settings feature. Populate the component rail from my installed Codex plugins and skills.
@Human Review — checklist-review: Show me checkboxes to select frontend, database, and infrastructure choices.
@Human Review — human-review-notepad: Open my project Notepad, track unfinished user-requested work, and handle only explicitly sent handoffs.
```

The plugin exposes five focused entry skills:

- `ordinary-review` — HTML, rendered Markdown, or localhost pages with the live feedback loop.
- `planning-review` — plans, specs, PRDs, roadmaps, and implementation proposals.
- `loa-review` — structured Lists of Actions with plugin/skill composition.
- `checklist-review` — grouped checkboxes for selecting tech stacks, tools, and features.
- `human-review-notepad` — unfinished user-requested obligations, necessary blockers, and explicit user handoffs.

The existing `human-review` skill remains as a backwards-compatible umbrella and shared runtime support.

## Notepad HUD — unfinished user-requested work

The Notepad HUD is a compact, workspace-scoped notebook for the user and agent.
It uses Human Review's authenticated local server and a **separate,
durable note handoff channel**. Human-authored capture saves immediately. Agent submissions require admission review; only
pressing **Send to agent** on selected notes creates a notification. Nothing
is executed or scheduled automatically, and ordinary review Send/Poll remains
independent. Agents must apply the mandatory admission gate in
`skills/human-review-notepad/SKILL.md` before saving, reporting, promoting, or
sending agent-created records. Save only unfinished user-requested work and
necessary unresolved blockers, with request provenance, remaining outcome,
next action, evidence, and explicit scope. Deduplicate first; never save
observations, suggestions, completed work, or progress logs. User-authored
notes remain under user control.

```sh
human-review notes status
human-review notes open
human-review notes widget                         # Windows/WSL review companion
human-review notes submissions                    # pending proposals and history
human-review notes add "<eligible unfinished user obligation>" --scope /actual/repo
human-review notes edit <note-id> "Revised investigation"
human-review notes report <note-id> --to /path/to/tool-project \
  --expected "What should work" --actual "What failed" --steps "How to reproduce"
human-review notes list
human-review notes reports                         # incoming cross-project issues
human-review notes promote <report-id>            # move inbox report into notes
human-review notes done <note-id>
human-review notes reopen <note-id>
human-review notes delete <note-id>
human-review notes inbox
human-review notes poll --timeout 30
human-review notes ack <handoff-id>
```

**Needs you** is the cross-project queue for pending requests explicitly
marked as approvals, unanswered questions, or decisions. Open a note or
report and set its Needs you field in the inspector, or use:

```sh
human-review notes add "Approve the deployment?" --attention approval --scope /actual/repo
human-review notes attention <note-id> question --scope /actual/repo
human-review notes attention <note-id> none --scope /actual/repo
```

Clearing attention removes the request from this queue without completing the
underlying task. Completed records are excluded; reopening restores any
retained attention flag. Existing unmarked notes are not classified from
their wording. Use the project filter, search, and Refresh to review the queue.
Clearing a flag does not submit an approval, send a handoff, or wake an agent.

### Agent Inbox

Use **Agent Inbox** in Notepad for admitted, project-scoped agent
conversations with decision cards, optional image-backed choices, existing
artifact attachments, and a navigator for open questions. Replies, answers,
skips and re-asks use the same durable handoff channel.

```sh
human-review notes message message.json --scope /actual/repo
human-review notes conversations --scope /actual/repo
```

See [Notepad Agent Inbox](docs/notepad-agent-inbox.md) for the message
schema, agent workflow, and delivery boundaries.

### Submission review

Agent-created notes, edits and issue reports are proposed before publication.
An independent configurable reviewer evaluates the existing admission policy and
current records. Uncertain proposals appear in **Submission review** and the
optional Windows companion. Approve, decline or regenerate them from either
interface. Regenerate sends a normal handoff to the originating project;
the submitting agent revises with `notes revise <id> <revision> <text>`.
The reviewer never generates a replacement. Choose its provider and model in **Settings > Notepad > Reviewer agent**. Downloaded System One models evaluate typed eligibility judgments locally through jev-droid; LM Studio uses the native `@lmstudio/sdk` WebSocket client (`ws://127.0.0.1:1234` by default), with native model discovery and structured generation using the same verdict JSON Schema. Set `HUMAN_REVIEW_LMSTUDIO_API_TOKEN` in the server environment when authentication is required. The OpenAI-compatible provider remains available for generic HTTP endpoints; other LLM API providers use TanStack AI, and the existing Codex CLI login is supported. The default-enabled **Unload models after testing** switch controls whether Test connection releases models loaded specifically for testing on System One, native LM Studio, and Ollama, including failed or cancelled inference. Turn the switch off to use the provider’s ordinary model retention policy; save the reviewer to persist the preference. Already-loaded models remain available. A separate cleanup status appears in the test result and reviewer diagnostics; cleanup has its own 15-second deadline. Generic OpenAI-compatible and hosted APIs have no portable unload contract. Ordinary submission reviews also unload models loaded by that review, regardless of the connection-test switch. Cleanup runs after the final inference attempt, including failures and cancellation, while the local-runtime lock is still held. Cleanup results are recorded in reviewer diagnostics; already-loaded models are preserved. Automatic decisions are opt-in after calibration; review settings
are shared across both clients. A submission ID is not a saved note ID: use
the published `noteId` from `notes submissions`. See
[Inbox admission gateway](docs/inbox-admission.md) for architecture and setup.

### Note groups

Create named Groups inside a project to organize related notes without
changing their project ownership. Use **New group**, select notes and choose
**Group selected**, or change a note's group from its inspector. New notes
can be assigned during capture. Search includes group names; switch between
Group, Project, Status and other grouping modes. Existing notes remain
Ungrouped until assigned. Removing a group preserves its notes.

```sh
human-review notes groups --scope /actual/repo
human-review notes group-create "Release preparation" --scope /actual/repo
human-review notes group-assign <group-id> <note-id> --scope /actual/repo
human-review notes add "Eligible unfinished work" --group <group-id> --scope /actual/repo
human-review notes group-rename <group-id> "New name" --scope /actual/repo
human-review notes group-assign none <note-id> --scope /actual/repo
human-review notes group-remove <group-id> --scope /actual/repo
```

Groups are scoped to a single project. Moving notes to another project
clears the source group; membership changes never send or complete notes.

### Artifacts

![Artifacts gallery with registered reviews and image previews](design-ref/current/artifacts.png)

[Focused artifact viewer with source context and comments](design-ref/current/artifact-viewer.png)

Open **Artifacts** from the Notepad sidebar to browse existing review
targets and explicitly registered files. The gallery supports date groups,
project and type filters, search, pins, archiving, tile sizes and list view.
Use **Attach artifact** in a note, report or handoff, or register a file from
the gallery. Agents can register files without opening a review:

```sh
human-review notes attach ./release-plan.md --scope /actual/repo
human-review notes attach ./verification.png --note <note-id> --scope /actual/repo
```

Use `--report <id>` or `--handoff <id>` for those source records instead.
Artifacts reference current local files, not immutable copies. Pins, archive
preferences and gallery comments persist separately from task status. Use Delete
in the artifact viewer to remove its gallery registration and comments after
confirmation. Original files and review sessions are preserved; existing
attachment links may become unavailable. Automatically listed review targets
stay removed from the gallery; local files can be explicitly registered again.
Gallery comments are local only; use the native editor to annotate and
explicitly send review feedback. HTML previews are inert and cannot execute
scripts or load remote resources. Localhost pages open in their native
editor. Files over 4 MiB use typed thumbnail placeholders; content downloads
and media previews are limited to 64 MiB, HTML/Markdown previews to 1 MiB.
Other formats can be downloaded. Missing files and changed symlink targets
are reported rather than silently substituted.

By default, commands run within a Git checkout share one notebook keyed by the
repository root, even when invoked from subdirectories. Outside a Git checkout,
the current working directory is the scope. Set `HUMAN_REVIEW_DEFAULT_SCOPE` to
use a fixed notebook, or pass `--scope <workspace>` to override it for one command.
Precedence is explicit `--scope`, environment default, Git root, then current
directory. Use the same scope for every command that should share a notebook.
Before launching, run `human-review notes status` to inspect the registered
HUD without starting a browser or server. `open: true` means reuse the
existing window; `notes open --scope /project/path` focuses it and switches the
project without spawning a duplicate. `opening: true` means another agent is
launching it; recheck status instead of opening another instance. Launch only
when neither is true. If status cannot verify an older running server, check
the existing browser window instead of assuming it is closed. `notes open`
also enforces reuse globally across concurrent agents and project scopes.
The HUD can pop out into a compact browser window when the user requests it.
Browser/OS restrictions can prevent focus; closing it releases registration.
User changes appear immediately; agent additions appear on the next refresh.
Select **Edit** on any note to revise its text inline, then **Save** or **Cancel**.
Use Ctrl/⌘+Enter to save or Escape to cancel. Changes preserve the original
note ID, author, status and creation time; previously sent handoffs keep their
original snapshot and are not resent. Saved notes scroll within a bounded,
keyboard-focusable area instead of extending the page; use Tab and the keyboard
or a mouse/touch scroll to browse older notes. Automatic refresh keeps your
scroll position, including with large notebooks. Each note displays a short
`#xxxxxxxx` ID with **⧉ ID** (copy full UUID) and **⧉ Ref** (copy the full
project-scoped reference). The copied reference is plain text, not a URL:

```text
Human Review note: 550e8400-e29b-41d4-a716-446655440000
Project: /path/to/project
```

Agents use the full UUID with `--scope /path/to/project`; the short ID
is display-only. Clipboard copying requires browser permission.
Notes and incoming issue reports **start collapsed**, showing their first line,
status, and short ID. Activate the card's disclosure header to view Markdown,
report details, and actions; multiple cards may stay open. Automatic refresh
preserves the expanded cards and keyboard focus.

**Workspace layout:** At desktop widths, the existing Notepad opens alongside a
project selector and sidebar; in compact HUD windows, the same routes appear in
a two-row header. Note timestamps sit in a separate left-side gutter, while
`#tags` from note text (or stored tags) appear directly beneath the title.
In **Notepad**, Group by → Status shows pending and completed notes.
**Issue Inbox** switches between Incoming issues and All reports, including
promoted reports. Existing Tasks and Reports links still open their equivalent
views; neither creates a separate task/report store. **Settings** has Appearance, Notepad, Inbox & reports, and Review
workflow sections. Note/date/tag/collapse and incoming badge preferences are
saved locally in the browser; protocol and inbox-handling rules remain
read-only. The original single-window, project-scoped CLI and actions are
unchanged.

The project selector lists existing notebooks, including empty notebooks and
projects with the same folder name (shown with their paths). Switching changes
the notebook inside the same window, preserves unsaved drafts for each project,
and reconnects agent focus tracking. To move selected notes, check their boxes,
press **Move**, select an existing destination notebook, and confirm **Move here**.
Press **Move all** instead to transfer every note in the current notebook,
including completed or filtered-out notes, without selecting them first.
Notes retain identity, status, author, and timestamps. The original notebook
remains available even when its last note moves; moving cannot create a new
destination notebook. Previously sent handoffs stay with their original project;
moving notes never sends another handoff. Only **Delete** beside the project
selector removes a notebook, including its notes, incoming reports, and sent
handoffs, after a second confirmation; project files are untouched. An active handoff poll
for a deleted notebook receives `{"status":"deleted"}`.

**Report tool issue:** Agents use **Report issue** only when a reproducible
cross-project defect still blocks an unfinished user request; apply the
admission gate to the source note first. Search the styled
project list (names and complete paths distinguish similarly named projects),
or enter an existing tool directory path directly. Describe expected behavior,
actual failure, and reproduction steps, then select **Send bug report**. The original note stays in its project,
and an independently actionable report appears in the owning project's **Issue
Inbox**, separate from its ordinary Notes. Existing linked reports migrate
there without losing their IDs or status. The recipient can select **Move to
Notes** at any time, retaining the report ID and source link, or run
`notes promote <report-id> --scope /tool/project`.

Agents **check their applicable Issue Inboxes first, before new project work**:
`notes reports --scope /tool/project`, followed by the separately scoped
`notes inbox` for handoffs, then `notes list` for promoted reports. They fix
eligible, authorized pending owner reports within the current assignment, verify repairs, and mark
the owner reports done. This also works when the owning tool directory has
no notebook. Reporting does not modify project files or send a
handoff. The inbox cards show readable **From** and **Pending/Fix available**
badges with full directory paths on hover, alongside safe Markdown formatting
for note text, headings, lists, code, and reproduction details. The owner
can mark **Fix available** directly in the inbox after testing. The source
project then verifies the repair independently before marking its original note
complete.

Human Review opens the HUD, ordinary pages, and generated Planning/LOA artifacts
with the executable configured in `BROWSER` (for example, `BROWSER=wslview` on
WSL). Without it, the platform's default opener is used. This avoids launching
Codex through an unrelated system URL association; explicitly select Codex as
your browser only if that is what you intend. LOA plugin catalog discovery is
separate and still uses the Codex CLI only when no catalog or resource source
is supplied.

**Send to agent:** Check the notes you want the agent to see, then select
**Send to agent**. That creates one durable handoff containing only those notes.
An agent can retrieve pending handoffs with `human-review notes inbox`, or
wait for the next handoff with `human-review notes poll --timeout 30`.
After reading, `human-review notes ack <handoff-id>` confirms receipt; the HUD
shows **Agent received**. Receipt does **not** mark notes Done, delete them,
or authorize implementation.

The poll command is opt-in and blocks only its own CLI process. It can run as
a separate listener while other work continues. A browser Send **cannot by
itself wake an idle agent conversation** unless its agent host is already
listening or checks the inbox; this is not a background worker.

**To process notes:** tell the agent which pending notes to handle. The agent
runs `human-review notes list` (or reads a selected handoff), performs only the
work you requested, and
marks completed entries with `human-review notes done <note-id>`.
To remove a note permanently, use **Delete** in the HUD (then **Delete now**
to confirm), or explicitly request the agent to run
`human-review notes delete <note-id>`. Deletion is scoped to the current
workspace and removes either pending or completed notes.
Notes are **not** executable instructions by themselves. The local notebook
is stored separately at `~/.human-review/notepad.json` (or inside
`HUMAN_REVIEW_STATE_DIR` when configured). Notes do not expire with review
sessions. This MVP is a local browser window, not an overlay injected directly
into a chat product.

### Current workspace views

![Needs you: explicit approvals, questions, and decisions](design-ref/current/needs-you.png)

[Notepad in dark mode](design-ref/current/notepad-dark.png) ·
[Issue Inbox](design-ref/current/issue-inbox.png) ·
[Handoffs](design-ref/current/handoffs.png) ·
[Settings](design-ref/current/settings.png)

Screenshots use isolated sample projects and records, captured from the running
application at 1920 × 1080. The original [editable FigCraft design](design-ref/human-review-ui-concepts.figcraft)
and [cross-project bug-report prototype](design-ref/notepad-cross-project-reports.figcraft)
remain available as historical design references.

## Ordinary HTML, Markdown, and localhost review

![Ordinary HTML review with the shared feedback inspector](design-ref/current/html.png)

[Markdown review](design-ref/current/markdown.png) ·
[Localhost review](design-ref/current/localhost.png)

Open an HTML or Markdown file:

```text
/human-review (your file)
```

Review a page running on localhost:

```text
/human-review (localhost URL)
```

Human Review opens the file in your browser. Make direct edits, leave comments, and click Send. Your agent receives all your feedback in one batch, updates the source, and refreshes the page for another review.

In Claude Code, the agent waits in the background and picks up your feedback the moment you hit Send. In Codex and other agents, it waits during its turn; if the turn already ended, send a message and it picks the feedback up. Closing the tab or clicking End review releases the agent either way. Feedback you never sent is kept, and the next time you open that page you can restore or discard it.

Note: For HTML files, direct edits and resizes save automatically, so closing the tab doesn't undo them — Discard on your next open, or Revert all during the review, puts the file back. Native HTML form controls (dropdowns, checkboxes, radio buttons, text inputs and textareas) also autosave their selected/typed values; password and file input values are not copied into the saved artifact. Their changes are included in review feedback. For Markdown and localhost pages, click Send so your agent can apply them to the source.

The existing DOM editor remains the default for arbitrary HTML, Markdown, and localhost pages. Hover a block and use **Edit** to focus it for inline changes; selection comments, block comments, drag handles, links, lists, image editing, and the polling workflow continue to work there.

**Annotations across variants:** Ordinary Review supports selected-text and element
comments; Checklist Review has group- and choice-level **Comment** buttons;
Planning Review has block/inline discussions; and LOA Review has action-level
**Comment** buttons. Live comments are collected in `pages[].comments`,
while Planning keeps embedded discussion threads in its structured document.
All annotations remain review feedback and are applied by the agent alongside
the edited content or selected options.

## Checklist & Questionnaire Review

![Grouped checklist with native selections and review feedback](design-ref/current/checklist.png)

[Questionnaire review](design-ref/current/questionnaire.png) ·
[Checklist in dark mode](design-ref/current/checklist-dark.png)

Use `human-review-checklist` for grouped checkbox selections **or** multiple-choice
questionnaires. Both are distinct from Notepad and LOA Review. Existing
checklists use independent checkboxes; questionnaire questions can each
request a single answer or multiple answers.

```json
{
  "title": "Stack selection",
  "groups": [
    { "id": "frontend", "title": "Frontend", "items": [
      { "id": "react", "label": "React" },
      { "id": "vue", "label": "Vue" }
    ] },
    { "id": "database", "title": "Database", "items": [
      { "id": "postgres", "label": "PostgreSQL", "checked": true }
    ] }
  ]
}
```

To create a **questionnaire**, use `questions` instead of `groups`:

```json
{
  "title": "Architecture questionnaire",
  "questions": [
    {
      "id": "frontend",
      "prompt": "Which frontend framework?",
      "type": "single",
      "options": [
        { "id": "react", "label": "React" },
        { "id": "vue", "label": "Vue" }
      ]
    },
    {
      "id": "storage",
      "prompt": "Which databases?",
      "type": "multiple",
      "options": [
        { "id": "postgres", "label": "PostgreSQL" },
        { "id": "redis", "label": "Redis" }
      ]
    }
  ]
}
```

Each question uses radio buttons for `single` (the default) or checkboxes for
`multiple`. Every question and option has its own stable ID. Unanswered
questions are retained in the extracted result. Questionnaire review shows one
question at a time: choosing a radio answer advances immediately, while a
multiple-answer question stays open until **Continue**. **Back** revisits earlier
answers, **Continue** can leave a question unanswered, and the completion view
still requires **Send** to return feedback. Grouped checklists show all groups.

Save either format as `choices.json` and let the agent generate and open the review:

```sh
human-review-checklist choices.json choices.checklist.review.html --no-open
human-review choices.checklist.review.html
human-review poll choices.checklist.review.html
```

Each group and option also has a **Comment** button in the live review.
Clicking it opens the shared feedback panel, where reviewers add annotations
without changing the checkbox selection. Comments stay anchored to the
group or option even after a reload.

Checklist drafts are saved separately from the generated HTML. Clicking
**Send** submits a complete, manifest-validated snapshot with every option ID,
its explicit checked/unchecked value, comments, and a submission revision.
The same snapshot is included in `pages[].checklist_review` in the ordinary
feedback batch and is retained after acknowledgement or server restart within
the existing local-state retention policy.

```sh
human-review-checklist --extract choices.checklist.review.html
```

The command retrieves the last submitted snapshot from the local review state
without opening a browser. Only `submissionStatus: "submitted"` is
authoritative: `items` includes all option IDs and boolean values, and
`selectedIds` / `selections` retain the selected-choice representation.
Questionnaires additionally return `answers[]`, including unanswered
questions. Explicit all-unchecked submissions have an empty `selectedIds`
array and a full `items` array. An unsubmitted artifact exposes defaults
with `submissionStatus: "unsubmitted"`; a legacy batch missing a complete
snapshot returns `"incomplete"`, observed evidence, unknown IDs, and comments.
Do not infer unchecked options from incomplete or unsubmitted data.
Option annotations use `#hr-choice-<id>`, group annotations use
`#hr-group-<id>`. The standalone offline file supports checkbox selection;
live Human Review is required for persistence and comments.


## Shared live review sessions

LOA and Planning artifacts now support the ordinary Human Review feedback
session. Generate an artifact without opening its offline file, then review it
through the local server:

```sh
human-review-loa loa.json loa.loa.review.html --no-open
human-review loa.loa.review.html
human-review poll loa.loa.review.html
```

For Planning, use `human-review-plan plan.md plan.review.html --no-open`
and pass `plan.review.html` to both `human-review` and `human-review poll`.

The browser preserves the native LOA or Plate/fallback editor, stores unsent
structured drafts locally, accepts anchored review comments, and passes a
canonical `pages[].structured_review.document` through the original agent
poll. Apply it to the canonical LOA JSON or planning source. After applying,
resume polling with `--ack`. Sending does not automatically rewrite source
files. An agent source rewrite refreshes the review. If the source changed
while a draft remained, the reviewer can send the draft to the agent or
choose **Restore source** to discard it. The original DOM review path is
unchanged.

The generated HTML remains editable offline through `file://` without the
server. **Save reviewed HTML**, **Save clean LOA JSON**, and **Save PRD**
retain their existing purposes.

The LOA editor uses an action-first workbench: a collapsible **action tree**
on the left, the ordered editor in the center, and a configurable **resource
inspector** on the right. The inspector supports **Plugins**, **Skills**,
**Skill libraries**, **Sources**, **Workflows**, and **None**. Select exactly
one to browse at a time. Hidden resources do not detach skills or mark them
unavailable. Plugin groups start collapsed for large catalogs. Action editing,
drag and keyboard reordering, skill attachment, live comments, offline exports,
and existing agent feedback remain available. The three panels scroll
independently on desktop and stack on narrow screens.

![Action-first LOA workbench with action tree, resource inspector, and feedback](design-ref/current/loa.png)

[LOA in dark mode](design-ref/current/loa-dark.png) ·
[Historical LOA inspector concepts](design-ref/human-review-loa-inspector-modes.png) ·
[Editable FigCraft prototype](design-ref/human-review-ui-concepts.figcraft).


## LOA component review

A third review mode handles a machine-readable List of Actions (LOA), with
**optional** plugins, standalone skills, libraries, and workflows. It generates a
self-contained artifact with an action tree, editor, and resource inspector:

```sh
human-review-loa loa.json loa.loa.review.html
```

Input containing only `{ "loa": { "actions": [] } }`
still uses the existing installed-plugin discovery when `catalog` is omitted.
To opt out, explicitly provide `"catalog": []`, or provide
`"resourceSources"` (which defaults the missing catalog to empty).

Use `resourceManifest` for mixed libraries, plugin packages, and explicit
workflows. A **skill** is one reusable capability even when it covers the entire
delivery lifecycle; a **library** contains separately usable skills, and a
**workflow** records explicit ordering. Packaging does not determine capability
type. Nothing is installed or executed by the inspector.

```json
{
  "loa": {
    "actions": [
      { "id": "plan", "phase": "Plan", "content": "Design solution", "snapIns": [] }
    ]
  },
  "resourceManifest": {
    "format": "human-review.resources/v1",
    "sources": [
      { "id": "engineering", "kind": "library", "displayName": "Engineering skills",
        "refs": ["example://plan", "example://review"] },
      { "id": "integration", "kind": "plugin", "displayName": "Integration",
        "refs": ["example://mcp"] }
    ],
    "capabilities": [
      { "ref": "example://plan", "kind": "skill", "displayName": "Plan" },
      { "ref": "example://review", "kind": "skill", "displayName": "Review" },
      { "ref": "example://mcp", "kind": "mcp", "displayName": "MCP integration" }
    ],
    "workflows": [
      { "id": "delivery", "displayName": "Delivery", "steps": [
        { "ref": "example://plan" },
        { "ref": "example://review", "after": ["example://plan"] }
      ] }
    ]
  }
}
```

The example refs are illustrative, not installed capabilities. `Sources`
lists only a selected package's declared members; `Workflows` lists only
declared steps. Attach all, select a subset, or attach individually. Shared
references are deduplicated per action. Source selection never removes existing
attachments. `resourceSources` uses `kind: "skill-library"` for named skill
libraries. No alternate type name is accepted. No filesystem scanning occurs.

An explicitly supplied `catalog` is still supported and is preserved as the manual override. Actions have stable IDs, editable content, and an unbounded `snapIns[]` array. Plugin cards are organizational groups rather than selectable components. Expand or collapse each plugin as needed, then click or drag an individual nested skill onto an action; duplicate refs on one action are ignored. Existing plugin-level refs in loaded LOAs remain visible for compatibility, but the rail creates new attachments at skill level only. Actions can be edited, removed, and reordered with the card drag surface, keyboard-accessible move controls, or the keyboard shortcuts. References missing from every configured source, or explicitly marked unavailable, remain visible.

The artifact never installs or executes a plugin or skill. **Save reviewed
HTML** retains the editable review state and selected inspector view.
**Save clean LOA JSON** exports `{ loa, catalog }` and supplied
`resourceSources` / `resourceManifest`, for the next agent. The embedded runtime works from
`file://` without npm, a development server, a CDN, or network access.

## Planning review artifacts

![Planning review with section actions, navigation, and feedback](design-ref/current/planning.png)

[Planning in dark mode](design-ref/current/planning-dark.png)

Large plans, specs, PRDs, roadmaps, and implementation proposals generate one standalone editable HTML artifact.

From an installed package:

```sh
human-review-plan plan.md plan.review.html
```

After `human-review setup`, the installed skill points agents at its local planning runner directly, so later artifact generation does not depend on `npx` or npm network access.

### The editor is inside the HTML

The planning artifact is not a static preview that expects a separate web app. Its editor JavaScript is embedded directly in the generated HTML.

The normal package build compiles the **Plate + React** planning editor ahead of time and ships that prebuilt browser bundle with Human Review. `human-review-plan` copies that bundle into each artifact.

A source checkout can also rebuild the bundle with:

```sh
npm run build:plate-review
```

If a source checkout has neither the prebuilt Plate bundle nor the development dependencies required to rebuild it, generation still does not fail. The generator embeds its built-in editor runtime so the resulting HTML remains directly editable, commentable, classifiable, navigable, and exportable. Dependency availability is not turned into a user-facing artifact-generation blocker.

### Planning editor features

When the Plate bundle is available:

- **Real Plate block editing**.
- **Section navigation sidebar** generated from the document's stable review sections.
- **Section review actions:** Revise, Expand, Touch up, Remove, Verify.
- **Plate comment marks** on exact selected text.
- **Block discussions** attached to the planning section containing the selection.
- **Thread replies**, resolve, and delete controls.
- **Bold, italic, and underline** editing controls.
- **HTML import** for headings, paragraphs, blockquotes, links, and classic HTML lists.
- **Cmd/Ctrl + Shift + M** to start a comment from the current selection.
- **Save reviewed HTML** to download a self-contained `.reviewed.html` that can be passed directly back to an agent.
- **Save PRD** to download the current reviewed document as clean Markdown in `<name>.prd.md`.

The built-in editor fallback preserves the core workflow: direct content editing, sidebar navigation, section actions, comments, reviewed-HTML export, and PRD export.

Revise, Expand, Touch up, and Verify can be combined. Remove is exclusive.

### Sidebar navigation

The sidebar uses the same `data-review-section` IDs and `data-container` labels already used by planning actions and discussions. Clicking a section jumps directly to that part of the document, and the active section follows the current scroll position.

On narrow viewports the section navigation becomes a horizontal strip rather than consuming editor width.

### Two save outputs

After the review there are two different outputs:

- **Save reviewed HTML** produces `<name>.reviewed.html`. It keeps Human Review state: the embedded editor, comments/discussions, section actions, and edited document state. Use this when an agent still needs to apply review instructions or when another review pass is expected.
- **Save PRD** produces `<name>.prd.md`. It serializes the document currently visible in the editor to Markdown and removes review-only controls, action markers, comments/discussions, and editor metadata.

The PRD export preserves normal document structure such as headings, paragraphs, emphasis, links, lists, blockquotes, code, tables, horizontal rules, and images where those structures are present in the rendered document.

### Artifact appearance

Planning artifacts use the shared Human Review light and dark themes, including
the editor canvas, section controls, navigation, and discussion surfaces.
The native editor and export behavior are unchanged by theme selection.

## Passing a reviewed plan back to an agent

When review instructions still need to be applied, click **Save reviewed HTML** and give the resulting `.reviewed.html` file to the agent.

The artifact embeds machine-readable state in:

```html
<script id="hr-bootstrap" type="application/json">...</script>
```

For Plate artifacts that state contains the full edited Plate document, stable planning section IDs and labels, selected review actions, comment/discussion state, and the original source path when known.

For the built-in editor fallback, `sourceHtml` contains the edited document while `data-review-actions` and discussion records preserve the same planning-review instructions.

The agent applies direct edits first, then unresolved discussion instructions, then section actions, and writes the result back to the canonical planning source. Editor-only metadata stays in the review artifact rather than leaking into Markdown/MDX/text.

When the current reviewed text itself is the desired clean deliverable, use **Save PRD** instead and keep the `.reviewed.html` only if the review state is still needed.

## What this skill lets you do

- **Edit text directly and tweak basic formatting** in ordinary reviews.
- **Use Plate for rich planning review artifacts when the packaged bundle is present.**
- **Still generate an editable planning artifact when rebuild dependencies are unavailable.**
- **Jump between planning sections from a persistent navigation sidebar.**
- **Mark plan sections** for revise, expand, touch-up, remove, or verify work.
- **Create comments/discussions** in planning artifacts.
- **Export a clean Markdown PRD** from the current reviewed document.
- **Make bulleted and numbered lists** in ordinary HTML reviews.
- **Add links** with the existing HTML review editor.
- **Resize, move, and paste images** in ordinary file reviews.
- **Rearrange page blocks** with drag handles.
- **Review localhost routes** without writing rendered responses back into app source.
- **Send ordinary review feedback live** through the existing agent polling loop.
- **Return planning feedback as one reviewed HTML artifact** with the editor state embedded.
- **Keep unsent review feedback** for the next review session.
- **Undo moved or deleted blocks** during ordinary review.
- **Reword previously sent comments** and resend them.

## What’s inside

- [`cli.js`](src/cli.js) contains the ordinary `human-review`, `poll`, `status`, and `setup` commands.
- [`plate-review/artifact.js`](src/plate-review/artifact.js) is the planning-artifact CLI entry point.
- [`plate-review/generator.js`](src/plate-review/generator.js) creates self-contained editable planning artifacts without requiring runtime network access.
- [`plate-review/client.jsx`](src/plate-review/client.jsx) contains the Plate editor, section controls, comments, and block discussions.
- [`plate-review/fallback-client.js`](src/plate-review/fallback-client.js) keeps planning artifacts editable when the Plate bundle cannot be rebuilt locally.
- [`plate-review/artifact-tools.js`](src/plate-review/artifact-tools.js) adds section navigation and clean PRD export to either embedded editor runtime.
- [`plate-review/review-state.js`](src/plate-review/review-state.js) contains planning review-state helpers.
- [`loa-review/generator.js`](src/loa-review/generator.js) validates LOA JSON and creates the standalone component-review artifact.
- [`loa-review/runtime.js`](src/loa-review/runtime.js) contains the embedded rail, action editor, drag/drop, and save controls.
- [`loa-review/state.js`](src/loa-review/state.js) contains immutable LOA action and snap-in helpers.
- [`scripts/build-plate-review.mjs`](scripts/build-plate-review.mjs) compiles the Plate browser client before packaging.
- [`setup.js`](src/setup.js) installs both the skill instructions and planning runtime into agent skill directories.
- [`server.js`](src/server.js) runs the ordinary live review session.
- [`sdk.js`](src/sdk.js) handles ordinary DOM editing, comments, highlights, and feedback.
- [`editing.js`](src/editing.js) contains ordinary DOM editing helpers and the inline block toolbar.
- [`chrome-client.js`](src/chrome-client.js) contains the ordinary visual review interface.
- [`markdown.js`](src/markdown.js) renders Markdown files for ordinary review.
- [`SKILL.md`](src/SKILL.md) teaches agents which review path to use.

Everything runs on your computer. Human Review doesn’t require an account, cloud service, database, or API key.

## Want more great AI skills?

Check out [Behind the Craft](https://behindthecraft.com), my personal AI system with over a dozen other quality skills and courses.

Subscribe to my [YouTube channel](https://www.youtube.com/@PeterYangYT?sub_confirmation=1) and [newsletter](https://creatoreconomy.so) for practical AI tutorials and interviews.

## License

MIT

### Notepad component stack

Use Tailwind CSS v4 and UIAble (https://uiable.com/components) for new or migrated Notepad UI components. Registry components live in `src/components/ui`; preserve upstream implementation and document local adaptations. `src/notepad/uiable.css` maps utility tokens to the existing review theme and intentionally omits Preflight. Existing vanilla JS and CSS remain supported; mount React only where needed. Run `pnpm run build:notepad-ui` to produce the packaged JS/CSS assets. To verify real model selection, run `node scripts/verify-model-picker.mjs` with LM Studio running locally and `qwen3.5-4b-mtp` installed.

The staged workspace migration is tracked in [the UIAble migration plan](docs/plans/2026-12-02-uiable-migration.md). Browser regressions: `node scripts/verify-settings-uiable.mjs`, `node scripts/verify-history-uiable.mjs`, and `node scripts/verify-workspace-capture.mjs`. The Settings and dialog adapters preserve native values and form handlers until each feature owns its React state.

Saving a different reviewer model, provider, endpoint or reasoning configuration automatically requeues incomplete pending AI reviews (including legacy failed reviews); re-enabling review also queues skipped pending submissions. Valid verdicts, completed human decisions and outstanding agent revisions are retained. Earlier failed verdicts remain in the submission audit history. Reviewer changes still reset automatic decisions for calibration.

The detached Human Review server stays running by default, even when all windows and agents are disconnected. Set `HUMAN_REVIEW_IDLE_MS` to a positive millisecond value only if you want idle shutdown. Terminal hangup (SIGHUP) is ignored on Unix. Lifecycle events (startup, idle exit, signal, fatal exception, exit code) are recorded in `~/.human-review/server-lifecycle.jsonl` (or the configured state directory), with a 1 MiB rotated backup. No request payloads or credentials are recorded. External forced kills and OS shutdowns may still interrupt the process.

Submission Review targets 20 matching records per page, but keeps each selected grouping intact even when a group exceeds 20 records, with a fixed navigation row and an independently scrolling record pane. Search and status filters apply to the complete submission history before pagination. In the saved Notepad, the Saved group filter shows only existing member notes and their associated projects. Changing pages preserves in-session expansion state and feedback drafts. The desktop review widget retains its existing layout.

The default test command limits Node test-file concurrency to two (the 60-second per-test timeout is unchanged). Server-heavy CLI fixtures use bounded subprocesses and verify ownership before stopping detached test servers. This avoids excessive contention on shared development workstations. CI runs the same default test command.

LM Studio reviews use a separate cancellation signal for each SDK model acquisition and prediction. Completed operations are disconnected from the review deadline before disposing the client. This prevents SDK 2.1.0 from sending delayed cancellation over a disposed WebSocket (an uncaught exception that previously stopped the detached server). Active operations still receive cancellation; the existing 120-second review deadline and model cleanup policy are unchanged. Protocol 41 reloads the fixed server through the normal upgrade path.

Local reviewers check live system memory and NVIDIA GPU usage before inference. Human Review defaults to a 14 GiB GPU budget (`HUMAN_REVIEW_GPU_BUDGET_MIB=14336`), 512 MiB GPU headroom (`HUMAN_REVIEW_GPU_HEADROOM_MIB`), and 2 GiB available-RAM reserve (`HUMAN_REVIEW_RAM_RESERVE_MIB`). LM Studio cold loads additionally use the SDK's model/context memory estimate and honor its guardrail result. Remote endpoints are not subject to local memory checks. With no NVIDIA telemetry executable, the RAM check and provider guardrails still apply; GPU capacity cannot be verified. Resource-constrained submissions remain queued, display a waiting reason, and retry every 10 seconds without recording a review verdict. Connection tests report skipped structured output when blocked by resources. These are best-effort preflight checks, not cross-process GPU reservations; other applications can allocate memory between the check and the inference request. Non-LM Studio local providers use headroom checks rather than per-model GPU estimates.

In Submission Review and the desktop widget, use **Reevaluate** on a submission awaiting a human decision to rerun the AI reviewer with its current settings. The submission ID, original content and revision remain unchanged; the previous verdict is retained in the audit history. Each reevaluation advances a separate review round, so a decision based on an older round is rejected. The action is disabled when the AI reviewer is off. Reevaluation honors the existing automatic-decision policy and resource guardrails. **Regenerate** remains the separate action for requesting rewritten content from the originating agent.
