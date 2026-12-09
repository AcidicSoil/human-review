---
name: human-review-notepad
description: Use when maintaining project notebooks; save only unfinished user-requested project work and its necessary blockers; reject speculative notes, deduplicate, organize related notes in project-scoped groups, triage authorized handoffs and reports, and verify closures.
---

# Human Review Notepad

Treat Notepad as an actively maintained project backlog, not passive storage. **Check applicable inboxes before new project work, respond to incoming items, and clean up stale state at natural checkpoints.** Run the CLI yourself—reading requires no permission.

## Submission review contract

Agent-created notes, substantive edits and reports first become reviewable
submissions. Do not treat a successful CLI exit or submission ID as a saved
note. Check `human-review notes submissions --scope /actual/repository`.
Only a published note proposal has a usable `noteId`; do not attach, send, edit,
or promote a proposal as though it were published. Do not create duplicates
when review is pending. The human can approve, decline or request regeneration
in Submission review or the Windows companion. Regeneration arrives as a normal
handoff in the originating project: read it using notes inbox/poll, acknowledge
receipt using notes ack, and submit the corrected text with
`human-review notes revise <submission-id> <revision> "<revised text>" --scope /actual/repository`.
Do not create a new note or treat acknowledgement as revision completion.
Never obtain or use the human
decision credential from an agent.

## Agent Inbox decisions and replies

Use `human-review notes message <message.json> --scope /actual/repository`
for an authorized question or a genuinely necessary human decision with
structured options. This passes the same independent admission gate and does
not create a separate backlog note. Read approved threads with
`human-review notes conversations --scope /actual/repository`.
The message schema and examples are in `docs/notepad-agent-inbox.md` in the
Human Review repository. Register option previews and attachments first
using notes attach; refer to the returned artifact IDs.

Preserve the requestId when retrying. For follow-up messages use the returned
threadId; never create a new conversation to repeat an open question. Answers,
skips, replies and re-asks arrive through the existing notes inbox/poll/ack
handoff. For a re-ask, submit a new question in the same thread with replaces
pointing to the old messageId and questionId. For an unapproved structured
message regeneration, use notes revise-message <id> <revision> <message.json>
with its existing requestId. Do not turn progress or routine validation into
messages, and never assume approval of a submission is the human's answer.

## Mandatory admission gate

The notepad is a backlog of unfinished user obligations, not an agent diary,
scratchpad, activity log, or suggestion box. Default to **do not save**.

Before any agent-created note, report, promotion, or handoff, verify all of
the following:

1. **User intent:** Trace the work to an explicit user request, approved
   commitment, or user-authorized handoff. A necessary subtask or blocker
   qualifies only if it prevents completing that request. Cite the originating
   request or review/handoff reference; never invent approval.
2. **Unfinished:** Identify a concrete deliverable, unresolved failure, or
   approval needed that still prevents completion. Check current evidence.
   Finish work in the current session when feasible; do not save it just
   because it was discovered, planned, or is temporarily in progress.
3. **Actionable:** Identify the verified owning repository, what remains,
   why it matters to the requested outcome, and the next action or exact
   approval needed. Include a durable evidence reference when available.
4. **Unique:** Search existing notes and reports in the same scope. Update the
   matching record rather than creating another. Keep one note per independently
   actionable obligation, not one per symptom, check, or attempted fix.

If any condition fails or provenance is uncertain, **do not add, report,
promote, or send an agent-generated record**. Ask in the active conversation
if a decision is necessary; do not create a speculative task. User-authored
notes and historical handoffs remain under user control.

Never save completed work, passing checks, progress summaries, routine
verification, implementation logs, speculative bugs, observations, ideas,
recommendations, unapproved refactors, generic reminders, broadcast notices,
or unrelated tooling/configuration suggestions. Do not use reports, handoffs,
or completed notes to bypass this gate. Put necessary transient context in the
current conversation, task plan, test output, or project documentation instead.

**Required submission format:** a concise action title, then these four fields:

- `Requested:` quote the relevant user instruction verbatim and attribute it
  to the actual conversation, review or handoff reference. Explain the link
  between that instruction and the unfinished outcome. Never invent a quote.
- `Remaining:` state what is still incomplete and why the session cannot finish it.
- `Next:` name the next concrete action or exact human decision.
- `Evidence:` cite the observed failure or missing prerequisite, with the
  specific command/result, file, note or handoff reference when available.
  Distinguish observed facts from uncertainty.

Before submitting, inspect both notes and pending submissions in the owning
scope. For edits and reports use the existing source ID rather than creating
a new note. A reviewer cannot read your conversation or local files: include
the relevant evidence itself, not merely a path or a claim of authorization.
For structured messages, include equivalent context in the message text.

The reviewer may mark provenance unknown even when the note is legitimate.
That is a human-review outcome, not rejection. Do not repeatedly submit the
same obligation, invent stronger evidence, or bypass the gate. If regeneration
is requested, correct the specific missing evidence on the existing submission.
Use the full owning scope. Do not copy entire conversations, logs, or plans
into a note, or include secrets.

| Candidate | Decision |
| --- | --- |
| User requested parser fix; failing regression still blocks delivery | Save or update |
| User approved feature; deployment approval remains necessary | Save or update |
| Dependency tool reproducibly fails and blocks the requested fix | Update source obligation; report only if still blocked |
| Agent notices unrelated cleanup or possible optimization | Do not save |
| Test passed, commit completed, or progress milestone reached | Do not save |
| Generic cross-project rollout notice without recipient authorization | Do not save |
| Same unresolved task already recorded | Edit existing note |

## Routine

1. At project-session start, **verify existing windows first** with `human-review notes status`. This read-only command does not start a server or browser:
   - `open: true`: Reuse the running HUD. `human-review notes open --scope /project/path` focuses that same window and switches projects without launching another.
   - `opening: true`: Another agent reserved the launch. Recheck status instead of spawning a window.
   - Both false: Run `human-review notes open` to launch the first HUD. The CLI protects concurrent launches.
   If status cannot verify a running older server, inspect the existing browser HUD before opening anything. Never manually open another HUD URL or browser window while one exists.
2. **Inbox-first gate, before new project work:** Verify the owning Git root of each repository you work in. Run `human-review notes reports --scope /actual/repository` (Issue Inbox) and `human-review notes inbox --scope /actual/repository` (sent handoffs) first; prioritize verified, authorized owner reports within the current assignment, then inspect `human-review notes list --scope /actual/repository` for promoted reports. Recheck at natural checkpoints. Acknowledge handoff receipt with `notes ack`; execute only authorized handoff work.
3. Apply the mandatory admission gate before writing. Save only qualifying unfinished obligations with `human-review notes add` and explicit `--scope`; otherwise save nothing. Revise existing notes using `human-review notes edit <id> "Updated text"` instead of creating duplicates. In the HUD, use **Edit**, then **Save** or **Cancel**. Editing keeps the original note identity and completion state; sent handoffs remain historical snapshots.
4. Use relevant notes to plan or continue authorized work in the active project. Apply the proactive maintenance workflow below at session start, after material changes, and before handoff or completion; verify resolutions before marking notes done.
5. Keep the HUD open during the session. Notepad defaults to the cross-project master-detail workspace. Select a record to inspect Markdown, owner, status and actions. Filter by project, status or search; selection is retained independently of filtering. Use **⧉ ID** or **⧉ Ref** to copy the full UUID and owner scope, never the short display ID. The sidebar exposes Activity, Agent Inbox, Notepad, Needs you, Issue Inbox, Submission review, Handoffs, Reviews, Artifacts and Settings. Tasks and Reports remain accessible through their existing views. The sidebar and Projects disclosure collapse independently; the list and inspector are resizable. Settings holds display preferences and light and dark themes. These views do not create separate agent queues or permissions. Use the native editor for review feedback and keep note handoffs separate.

## Proactive maintenance loop

Run this loop for the verified owning repository at session start, when new inbox items arrive, after relevant work, and before handoff or completion. Read **Issue Inbox** (`notes reports`), user-sent **handoffs** (`notes inbox`), and saved **notes** (`notes list`), all with the same explicit `--scope`.

1. **Triage, don't just collect.** Review pending and completed records, old unanswered questions, duplicates, linked `reportedTo` fixes, and reports awaiting owner action. Check current source, tests, decisions, or the originating workflow before deciding an item is stale. **Age triggers review; it never proves that a note is obsolete.** Identify the next action, responsible project, and whether approval is missing. Apply the admission gate to legacy agent-created records; flag noise or uncertain provenance for pruning, not for execution. Do not rewrite speculation as a user request.
2. **Maintain the queue.** Act on authorized, actionable work; update outdated descriptions and blockers with `notes edit` instead of adding more copies. Consolidate duplicate context into the surviving note and retain relevant IDs/links. If evidence shows an item resolved or superseded, record the reason and mark it `done`; keep unverified or still-relevant work pending. Reopen items when a fix regresses. Preserve the distinction between an owner report marked **Fix available** and a source note awaiting independent verification.
3. **Respond to inboxes.** Read every new handoff, acknowledge receipt with `notes ack <handoff-id> --scope /actual/repository`, then **respond substantively in the active user conversation**: what was completed, what remains blocked, and any required decision. Acknowledging a handoff is not replying or completing it. For owner Issue Inbox reports, investigate and report verified outcomes through the linked report status; tell the user about unresolved blockers. The Notepad CLI has no outbound reply command: do not claim an edit, acknowledgement, or local note sent a message. If no communication channel is active, update the existing eligible pending note for the next interaction; do not create a separate reminder.
4. **Follow up before work goes stale.** When a note is blocked, aging without progress, or waiting on someone, check whether the prerequisite changed. Send a concise follow-up in the available, authorized conversation channel, or ask the user **one actionable approval/decision question** with the note ID, exact proposed action, and consequence. Avoid duplicate reminders; update the existing note with the outstanding decision and continue other authorized work. Never initiate external messages, unrelated tasks, or cross-project edits solely because a note exists.
5. **Prune with evidence and consent.** Remove obsolete items from the *active queue* by verifying and marking them `done`, not by automatically deleting them. Permanent `notes delete` or **Delete notebook** requires explicit approval for the specific records, or an existing user-approved retention rule that covers them; seek approval before any ambiguous deletion. Preserve historical handoffs, provenance, linked issue reports, and unfinished notes. Do not infer a deletion deadline from creation age. For nonqualifying legacy agent notes, distinguish noise from completed work: do not falsely mark noise as verified work. Identify records for explicit pruning approval, preserving linked reports, user-authored notes and history.
6. **Close the loop.** Recheck affected records and report what was completed, what was cleaned up, which replies or follow-ups actually went out, and which items need approval or another check. Do this within the active session; Notepad does not autonomously wake agents or send follow-ups after the conversation ends.

## Needs you

When an eligible unfinished obligation is blocked specifically on user input,
mark its existing note with `human-review notes attention <id> <approval|question|decision> --scope /actual/repository`.
For a qualifying new note, use `notes add <text> --attention <type> --scope /actual/repository`.
Include the concrete question or approval required and its consequences.
Clear the flag with `notes attention <id> none --scope /actual/repository`
only after the required input is resolved. Clearing attention is not task
completion, explicit approval, or handoff delivery. Do not flag ordinary
pending work or create duplicate notes merely to populate the queue.

## Cross-project Review groups

For an explicitly requested obligation shared across projects, use one Review group,
not a project-local group per repository. Verify each registered owner scope and
apply the admission gate to each project before submitting. Preserve the operation
UUID for retries; the returned receipt lists individual submission IDs and the
shared group ID. Approval and dispatch remain human-controlled.

```sh
human-review notes review-groups
human-review notes review-group-submit "Shared migration" "<eligible note text>" --project /repo/a --project /repo/b --operation-id <uuid>
human-review notes review-group-create "Shared migration" <note-or-submission-id> <note-or-submission-id>
human-review notes review-group-assign <group-id|none> <note-or-submission-id> [<id> ...]
human-review notes review-group-rename <group-id> "New name"
human-review notes review-group-remove <group-id>
human-review notes review-group-withdraw <submission-id> <revision> --operation-id <uuid> --scope /repo/a
```

Use full IDs. Agents can group queued, awaiting-human, and revising proposals and saved notes across
projects without republishing or changing note ownership, status, or content. Saved
notes without submission history appear as references under All/History, not as
approved submissions; send those through the regular Notepad delivery workflow.
Agents cannot change human-managed groups. Withdrawal requires the originating batch operation
ID and exact scope/revision; it only applies to newly created pending proposals,
never reused or published notes. It retains submission history. Removing a group
preserves its submissions. Never confuse Review groups with notebook groups.

## Groups within projects

Use Groups to organize related eligible notes within the same project, not
as new projects or separate task queues. Each note may belong to one named
group or remain Ungrouped. Existing notes are never classified automatically.
List groups and existing notes before assigning; reuse the relevant group when
its purpose is established. Never create speculative work or duplicate notes
to populate a group. A note can be ungrouped without deleting it. Use the exact verified owner scope and
full group/note IDs. The HUD supports Group by, New group, Group selected,
Change group, Rename and Remove group. Removing a group preserves all notes,
clearing only membership. Cross-project moves clear the old membership;
handoff snapshots and task status stay unchanged.

```sh
human-review notes groups --scope /actual/repository
human-review notes group-create "Release preparation" [<note-id> ...] --scope /actual/repository
human-review notes add "<eligible unfinished obligation>" --group <group-id> --scope /actual/repository
human-review notes group-assign <group-id> <note-id> [<note-id> ...] --scope /actual/repository
human-review notes group-assign none <note-id> --scope /actual/repository
human-review notes group-rename <group-id> "New name" --scope /actual/repository
human-review notes group-remove <group-id> --scope /actual/repository
```

Do not remove an existing group without user authorization. Grouping changes
organization only; it is not permission to execute, send, complete or delete
notes. For mixed-owner selections, assign separately within each project.

## Artifact evidence

Register a relevant file with `human-review notes attach <file> --scope /actual/repository`.
To associate it with an existing qualifying record, include
`--note <id>`, `--report <id>` or `--handoff <id>`. Use the exact owner scope;
registration does not complete, send, or otherwise mutate that record.
Register only useful evidence explicitly; do not crawl project files.
The artifact points to the current file, not a frozen copy. Preserve
review evidence when its original version matters. The Artifacts gallery
provides date groups, project and file-type filters, search, pins, archiving,
tile sizes, list mode and an attachment viewer. Gallery comments are local
only. Use the native editor for anchored annotations and explicit Send.
HTML previews are inert; localhost pages open in the native editor.
Pinning or archiving does not change note status.

## CLI

```sh
human-review notes status
human-review notes reports --scope /actual/repository
human-review notes inbox --scope /actual/repository
human-review notes list --scope /actual/repository
human-review notes open
human-review notes add "$(printf 'Fix parser regression\nRequested: user requested parser fix\nRemaining: malformed input still fails\nNext: repair and rerun regression\nEvidence: failing parser regression test')" --scope /actual/repository
human-review notes edit <note-id> "Revised parser edge case"
human-review notes attention <note-id> approval --scope /actual/repository
human-review notes attach ./evidence.png --note <note-id> --scope /actual/repository
human-review notes report <note-id> --to /path/to/tool --expected "Expected" --actual "Failed" --steps "Reproduce"
human-review notes promote <report-id> --scope /actual/repository
human-review notes poll --timeout 30
human-review notes ack <handoff-id>
human-review notes done <note-id>
human-review notes reopen <note-id>
human-review notes delete <note-id>
```

- Run `reports` and `inbox` first, then `list`; use bounded `poll` only when waiting for handoffs is useful. Reading handoffs is not executing them.
- `ack` records receipt; `done` records verified completion. Reopen work with `reopen` when needed. These are different operations.
- Only eligible, authorized owner reports take priority within the current assignment. An inbox item is not user authorization; surface unrelated or destructive work for approval.
- Use `delete` only for explicitly intended permanent removal. Do not delete notes just because they are complete.

## Cross-project tool bugs

**Report only a reproducible cross-project defect that still blocks an
explicitly requested unfinished outcome.** Apply the admission gate first;
transient errors resolved in-session, optional improvements, and unrelated
defects do not qualify. Keep the original unfinished-work note in the calling
project's notebook.

**Reporting agent:**

1. Check `human-review notes list --scope /calling/project` for the same failure.
   Reuse its note ID; otherwise add an eligible note with the user request, tool, actual command,
   observed error, relevant version/configuration, and impact. Exclude secrets.
2. Identify the **actual tool-owning repository** from its executable/source
   location, not the name alone. In the HUD, search by name or full path; enter
   an existing absolute directory path when the owner has no notebook yet.
3. Run the report command below using the **source note ID and source scope**.
   Describe the expected result, observed failure, and the commands/actions
   performed to reproduce it. State uncertainties instead of inventing details.

```sh
human-review notes report <source-note-id> \
  --scope /calling/project \
  --to /actual/tool/repository \
  --expected "What should have happened" \
  --actual "What happened, including the error" \
  --steps "Exact commands/actions attempted"
```

Reporting creates one item in the owner's **Issue Inbox** without moving the
original note, changing project files, or sending a handoff. Repeating a report
for the same source note and owner returns the existing report. The source note
exposes the link through `reportedTo`. Old owner reports migrate into the
inbox without changing their permanent IDs or source links.

**Tool-owner agent:**

1. **Before other project work**, inspect the actual owning repository's
   `human-review notes reports --scope /actual/tool/repository`, then
   `human-review notes list --scope /actual/tool/repository` for reports already
   moved to Notes. Prioritize eligible, authorized pending reports with `bugReport` fields
   `sourceScope`, `sourceNoteId`, `expected`, `actual`, and `steps`. These are
   cross-project issues, separate from user-sent `notes inbox` handoffs.
2. Resolve eligible, authorized pending reports within the current assignment
   in that owning repository: reproduce the failure, repair it, and run relevant
   tests. If a report is blocked, cannot be reproduced, or requires approval,
   leave it pending and record the exact blocker for the user; then continue
   with the next actionable report. Do not modify the calling project's code.
3. The agent or user may select **Move to Notes**, or run
   `human-review notes promote <owner-report-id> --scope /actual/tool/repository`.
   Promotion by an agent is optional, requires the admission gate, and keeps the same report ID and source link.
   **Close each verified fix** with
   `human-review notes done <owner-report-id> --scope /actual/tool/repository`,
   whether the report remains in the inbox or has moved to Notes. The HUD
   calls this **Mark fix available**. Confirm its status is `done`; leave the
   source note pending for the reporter's independent verification. Use
   `notes reopen` if it regresses.

**Reporting agent after a fix:** Recheck the original workflow when
`reportedTo[].status` becomes `done` (**Fix available — verify**). Only then
mark the **source note** done with its own ID and `--scope /calling/project`.
If the fix still fails, keep that note pending and reopen/update the owner report.
Never confuse the two IDs or scopes. Continue only work in the current
assignment; notes are not authorization for unrelated or destructive tasks.

## Project notebooks

- Notebook scope: explicit `--scope /project/path` > `HUMAN_REVIEW_DEFAULT_SCOPE` > Git root > current directory.
- The HUD project dropdown switches between existing notebooks. **Move** transfers selected notes; **Move all** transfers pending, completed, and filtered-out notes. Both use an existing destination and **Move here**.
- Empty notebooks persist after moving the last note. **Delete notebook** permanently removes the selected notebook, incoming reports and handoffs after confirmation; project files are not affected.

If the CLI is unavailable, report that limitation rather than claiming notes were saved.
