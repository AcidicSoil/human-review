# Inbox admission gateway

## Design

The existing Human Review Node server owns the single durable queue in
`notepad.json`. Agents use the existing notes commands. New notes, substantive
edits and issue reports enter the submission queue, not the approved inbox.
The browser workspace and Windows companion are two clients of one API.

| Design | Decision |
| --- | --- |
| Synchronous agent self-review | Rejected: blocks callers and lets them bypass review. |
| Separate reviewer service and database | Rejected: duplicates state and deployment. |
| Existing server + durable asynchronous reviewer | Selected: one atomic storage owner. |
| Native Windows companion vs. WebView2/Electron | WinForms hosts WebView2: reuse Notepad CSS and review cards; Windows owns tray and window behavior. |

## Lifecycle and ownership

```text
notes add/edit/report -> queued -> independent Codex review
                              -> awaiting-human -> approve -> published
                                                -> decline -> declined
                                                -> regenerate -> revising -> queued (new revision)
                              -> automatic decision (explicitly enabled)
```

The queue deduplicates exact normalized text and the reviewer judges semantic
overlap with existing notes, reports and proposals. Each decision binds a
submission ID and revision. Source edits and reports also bind the source
note's last modification. A single atomic store write commits publication
with the approval state; repeating an approval returns the existing result.

The Codex adapter invokes a fresh read-only, ephemeral CLI process and
validates its JSON Schema output. Invalid output, failure and timeouts retain
the proposal for human review. Regenerate sends feedback through the existing project-scoped Notepad
Send/Poll/Ack handoff. The originating agent revises the proposal and
resubmits it using `notes revise <id> <revision> <text>`. The reviewer
only evaluates queued submissions, never authors revisions. At most four
revisions are permitted. On startup, queued submissions resume review;
revision requests remain in the durable handoff channel until received.
The existing channel is project-scoped, not agent-session-scoped.

## User workflow

- Open Human Review, then **Submission review** for pending proposals and history.
- Review the full proposal and reasoning. Approve, Decline, or Regenerate.
- In Settings > Submission review, change policy, confidence thresholds and
  widget preferences. Policies have versions; human decisions are audited.
- Run `human-review notes widget` on Windows or WSL to build and start the
  native companion (.NET 9 SDK required). The tray icon persists; the floating
  window can remain visible, show only when pending, or remain tray-only.
- Both interfaces refresh from the same server; one approval removes the
  proposal from both pending views. Unapproved proposals never appear as notes.

Agent commands return a submission object, not a published record. Run
`human-review notes submissions --scope /actual/repo` to inspect progress.
Use the returned `noteId` only after publication. Human-authored notes
remain direct writes through the browser's human credential.

## Security and calibration

The local server token identifies API callers; a separate per-process
decision capability protects human write and decision routes. This prevents
an agent from bypassing the gate merely by setting author=user. It is not
a security sandbox against hostile processes running as the same OS user:
the existing local browser-opening protocol exposes an opaque view URL to
authenticated clients, and same-user processes can access local state.
A hostile-agent deployment requires OS/process isolation and a separately
authenticated human channel.

Automatic decisions are off by default. Confidence is model-reported, not a
calibrated probability; the 90%/95% defaults are initial hypotheses.
All four required checks must pass for automatic approval. Exact duplicates
are deterministic; semantic judgments and request provenance remain
probabilistic. The reviewer cannot independently authenticate arbitrary
conversation/evidence references; the human can resolve that uncertainty.
Additional policy is editable without weakening the baseline safety rubric.

## Verification and deployment

Run targeted tests:

```sh
node --test test/notepad-admission.test.js test/notepad-admission-ui.test.js test/notepad.test.js
```

On Windows/WSL build the widget and run
`node scripts/smoke-review-widget.mjs` against an isolated temporary server.
The native shell uses the existing server-discovery file and loopback API.
It uses the Windows WebView2 runtime and the existing Notepad CSS, brand assets, and review client. Settings > Appearance owns the shared light/dark theme; changes persist on the server and synchronize across both surfaces. No second database or network service is needed.
No system startup entry is installed automatically. Existing live servers
must be restarted normally to load changed source; do not kill an active
review server or overwrite its persisted records.
