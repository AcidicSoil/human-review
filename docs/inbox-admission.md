# Inbox admission gateway

## Design

The existing Human Review Node server owns the single durable queue in
`notepad.json`. Agents use the existing notes commands. New notes, substantive
edits, issue reports and structured Agent Inbox messages enter the submission queue, not the approved inbox.
The browser workspace and Windows companion are two clients of one API.

| Design | Decision |
| --- | --- |
| Synchronous agent self-review | Rejected: blocks callers and lets them bypass review. |
| Separate reviewer service and database | Rejected: duplicates state and deployment. |
| Existing server + durable asynchronous reviewer | Selected: one atomic storage owner. |
| Native Windows companion vs. WebView2/Electron | WinForms hosts WebView2: reuse Notepad CSS and review cards; Windows owns tray and window behavior. |

## Lifecycle and ownership

```text
notes add/edit/report/message -> queued -> independent configured reviewer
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

The reviewer uses TanStack AI structured-output adapters for API providers. The existing Codex CLI path remains available for local login without API credentials. Both paths use the same extracted policy and JSON Schema and locally validate the verdict. Invalid output, failure and timeouts retain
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
- In **Settings > Notepad > Reviewer agent**, select the provider, model, reasoning effort and endpoint where supported. Test the connection with synthetic data and save explicitly.
- In Settings > Submission review, change policy, confidence thresholds and
  widget preferences. Policies have versions; human decisions are audited.
- Run `human-review notes widget` on Windows or WSL to build and start the
  native companion (.NET 9 SDK required). The tray icon persists; the floating
  window can remain visible, show only when pending, or remain tray-only.
- Both interfaces refresh from the same server; one approval removes the
  proposal from both pending views. Unapproved proposals never appear as notes.

Agent commands return a submission object, not a published record. Run
`human-review notes submissions --scope /actual/repo` to inspect progress.
Use the returned `noteId` only after note publication. Approved structured messages appear in [Agent Inbox](notepad-agent-inbox.md) without creating duplicate notes. Human-authored notes
remain direct writes through the browser's human credential.

## Reviewer provider implementation plan

1. Preserve the queue, original-agent handoff and native companion contract.
2. Extract the reviewer policy and verdict schema into `src/notepad/admission/agent/`.
3. Resolve the configured adapter once per review using `@tanstack/ai` and its official provider packages.
4. Persist non-secret configuration in the existing admission settings, with a monotonic reviewer version. Provider changes reset automatic decisions and invalidate in-flight results.
5. Place a separate provider form in Settings > Notepad, with an authenticated synthetic connection check.
6. Verify the actual SDK HTTP transport, persistence, settings placement, authorization and stale-result rejection.

| Provider | Server authentication |
| --- | --- |
| Codex CLI (compatibility) | Existing Codex login; optional model and reasoning override |
| OpenAI | OPENAI_API_KEY |
| Anthropic | ANTHROPIC_API_KEY |
| OpenRouter | OPENROUTER_API_KEY |
| Google Gemini | GEMINI_API_KEY or GOOGLE_API_KEY |
| Ollama | Local server URL |
| OpenAI-compatible | HUMAN_REVIEW_COMPATIBLE_API_KEY; optional on loopback |

Supply environment variables to the process that launches Human Review, not the browser. API model identifiers must be entered explicitly. The connection check uses synthetic input and can incur provider charges; it never modifies the queue. Remote providers receive the submission and related project notes, so choose a provider appropriate for that data. Custom endpoints require HTTPS or loopback HTTP and must not contain credentials in their URL. No keys are stored in the notepad database. The existing Codex adapter is intentionally retained rather than adding a separate sandbox/harness service. Claude Code CLI is not wired; Anthropic API is supported.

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
node --test test/notepad-reviewer-provider.test.js test/notepad-admission.test.js test/notepad-admission-ui.test.js test/notepad.test.js
```

On Windows/WSL build the widget and run
`node scripts/smoke-review-widget.mjs` against an isolated temporary server.
The native shell uses the existing server-discovery file and loopback API.
It uses the Windows WebView2 runtime and the existing Notepad CSS, brand assets, and review client. Settings > Appearance owns the shared light/dark theme; changes persist on the server and synchronize across both surfaces. No second database or network service is needed.
No system startup entry is installed automatically. Existing live servers
must be restarted normally to load changed source; do not kill an active
review server or overwrite its persisted records.
