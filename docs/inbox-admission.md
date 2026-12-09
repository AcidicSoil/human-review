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

The reviewer defaults to downloaded local System One models through jev-droid, TanStack AI
structured-output adapters for LLM providers, and the existing Codex CLI path.
Local decision models answer independent Noul questions in one request; code derives the
eligibility verdict. The LLM paths use the extracted policy and JSON Schema.
All paths validate results locally. Invalid output, failure and timeouts retain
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
| Local System One (default) | Existing jev-droid profiles; no API key; default profile `default` |
| Codex CLI (compatibility) | Existing Codex login; optional model and reasoning override |
| OpenAI | OPENAI_API_KEY |
| Anthropic | ANTHROPIC_API_KEY |
| OpenRouter | OPENROUTER_API_KEY |
| Google Gemini | GEMINI_API_KEY or GOOGLE_API_KEY |
| Ollama | Local server URL |
| OpenAI-compatible | HUMAN_REVIEW_COMPATIBLE_API_KEY; optional on loopback |

Supply environment variables to the process that launches Human Review, not the browser. LLM API model identifiers must be entered explicitly; System One uses a configured local profile name. The connection check uses synthetic input and can incur provider charges; it never modifies the queue. Remote providers receive the submission and related project notes, so choose a provider appropriate for that data. Custom endpoints require HTTPS or loopback HTTP and must not contain credentials in their URL. No keys are stored in the notepad database. The existing Codex adapter is intentionally retained rather than adding a separate sandbox/harness service. Claude Code CLI is not wired; Anthropic API is supported.

## Security and calibration

The local server token identifies API callers; a separate per-process
decision capability protects human write and decision routes. This prevents
an agent from bypassing the gate merely by setting author=user. It is not
a security sandbox against hostile processes running as the same OS user:
the existing local browser-opening protocol exposes an opaque view URL to
authenticated clients, and same-user processes can access local state.
A hostile-agent deployment requires OS/process isolation and a separately
authenticated human channel.

Automatic decisions are off by default. Settings > Notepad > Reviewer agent also supports disabling the AI reviewer entirely. Disabling cancels the active review and routes all queued and new proposals to human review without publishing them. Re-enabling retains the provider configuration; automatic decisions remain off. Confidence is model-reported, not a
calibrated probability; the 90%/95% defaults are initial hypotheses.
All four required checks must pass for automatic approval. Exact duplicates
are deterministic. The local judge separates textual eligibility from authenticated
provenance: an agent-supplied quote may support an approval recommendation,
but cannot authorize automatic publication. A user-authored source record does not authorize a later agent-proposed
edit or report. Until independently authenticated authorization is
available, System One approval remains a human decision. Missing evidence is unknown, not a policy violation.

The local judge batches narrowly scoped positive and disqualifying questions with explicit criteria. Comparison evidence is evaluated separately from eligibility; an empty, complete comparison corpus is unique without a model judgment.
A paired judgment requires one probability at least 0.7 and its opposing
probability at most 0.3. Any other pair remains unknown. For each definite
criterion, the decision score is the weaker of the supporting signal and the
complement of the opposing signal. Code uses the weakest such score for
approval and the strongest definite failure score for rejection,
not a calibrated joint probability. Raw probabilities are retained with the
review. Additional policy is evaluated independently and cannot override a
baseline failure. Automatic decisions still require human calibration.

Local System One uses `jev-droid models` to discover existing profiles and
`jev-droid --model NAME serve` to start a selected model when necessary.
The existing runtime owns the model lifecycle and idle unloading. Human Review
accepts only loopback endpoints and verifies the served model identity.
Managed adapters may advertise `models[].name` (StartLux) instead of
`data[].id`, or return 404/405 for an absent catalog. The absent-catalog path
uses the configured managed model identity only; every typed response must
match that exact identity. An available but mismatched catalog, native
catalog failure, or any other HTTP failure remains an error.
No hosted TypeSafe API or API key is used. Existing explicit LLM provider
settings remain intact until the user selects Local System One.
The default profile follows the local router's configured root model.
Use `node scripts/evaluate-admission-system-one.mjs --vram-mib 2048 --ram-mib 2048 default kev julia`
to compare these lightweight local profiles using the shared synthetic corpus; calibration is separate
from transport verification. In the initial five synthetic cases, the
configured Laya profile matched four expected verdicts; Kev and Julia each
matched one and deferred the others. Laya remains the starting profile.
These cases do not establish production accuracy or calibrated automatic
decisions. See https://docs.typesafe.ai/go/primitives.md for the typed
judgment design.

## Verification and deployment

Run targeted tests:

```sh
node --test test/notepad-system-one.test.js test/notepad-reviewer-provider.test.js test/notepad-admission.test.js test/notepad-admission-ui.test.js test/notepad.test.js
```

On Windows/WSL build the widget and run
`node scripts/smoke-review-widget.mjs` against an isolated temporary server.
The native shell uses the existing server-discovery file and loopback API.
It uses the Windows WebView2 runtime, locally served Web Awesome native
component styles, shared Notepad tokens, brand assets, and review client.
The minimize control collapses the window back to its launcher without
discarding decisions or feedback drafts. Settings > Appearance owns the shared light/dark theme; changes persist on the server and synchronize across both surfaces. No second database or network service is needed.
No system startup entry is installed automatically. Existing live servers
must be restarted normally to load changed source; do not kill an active
review server or overwrite its persisted records.


### System One evidence pipeline (question pack v2)

System One uses typed local `/v1/systemone` requests through the configured
jev-droid profile. The LM Studio reviewer remains a generative JSON Schema
workflow: its reported confidence is not the native probability output of a
decision-only model. Select the System One provider and the intended native
profile to obtain typed decision probabilities. No provider is switched by
this change.

The design follows the installed jev-agent, jev, jev-architect, typesafe-ai,
jev-eval and validate-evaluator guidance. Eligibility questions ask about
specific positive and negative evidence, with explicit Noul criteria. Simple
notes send only their text; source-dependent operations retain relevant source
text and custom policy. Uniqueness uses a separate request for comparison
records because those records are irrelevant to the other criteria. A complete
empty comparison set passes deterministically. Incomplete comparison evidence
or more than 6000 UTF-8 bytes of comparison records yields unknown rather than
a false pass. This provisional byte budget is not a guarantee of fitting each
backend's token window. The original 0.7 positive threshold is retained;
policy revision 2 also requires the opposing probability to be at most 0.3.
Opt-in automatic decision settings are unchanged. Source authorship and quoted user
requests do not authenticate authorization for a subsequent agent operation;
System One recommendations require human authorization for approval.
The UI preserves raw probabilities even on abstention; missing judgments are
shown as a dash, not zero. A composed decision score is not a calibrated
probability of correctness. Model identity, question-pack version, and judgment policy version are
stored with the verdict. Malformed outputs and provider HTTP errors use the
existing bounded retry and manual-decision fallback.

Diagnostic evidence, 2026-12-03: local Kev-0.8B-Q8_0, model snapshot
e551e319d483ff57e1ff208924b349d397cffc1c, six identical synthetic cases.
Before: 2/6 expected verdicts, 6 abstentions. After: 4/6 expected verdicts,
4 abstentions; completed and unsolicited cases changed from abstention to
the expected reject. Eligible and paraphrased duplicate cases still abstain.
The explicit truth control returned approximately 0.973 for a red apple
being red and 0.024 for it being blue. These are development diagnostics,
not independent accuracy, calibration, or latency claims. No thresholds
were tuned on these cases.

### Shared model evaluation

The same evaluation command accepts any configured local profile and an
explicit cold-load memory allowance in MiB. It checks available memory before
each inference and again before every actual cold launch, serializes profiles,
and only releases test-owned servers. No model-specific question pack or
hard-coded model name is required.

```sh
node scripts/evaluate-admission-system-one.mjs --vram-mib 2048 --ram-mib 2048 default julia kev
```

The supplied allowance must be appropriate for every named profile; use a
separate invocation when a larger model requires a different allowance.
The previous model-specific matched flags have been replaced by this common
command. Evaluation does not modify the saved reviewer configuration.

The matched six-case diagnostic ran through Laya (default), Julia and Kev
on 2026-12-03 using question pack v2. All 18 submissions returned typed
judgments; exact expected-verdict matches were 4/6, 3/6 and 4/6 respectively.
Abstentions were 0, 0 and 4 respectively. Julia and Laya incorrectly rejected
some uncertain cases. The control probabilities also differed: true/false
0.396/0.265 (Laya), 0.508/0.023 (Julia), and 0.971/0.024 (Kev).
These synthetic development results establish cross-profile transport
compatibility, not calibrated accuracy.

For an additional, read-only retrospective check against the human decisions
already stored in the notebook, use:

```sh
node scripts/evaluate-admission-system-one.mjs --history --vram-mib 2048 --ram-mib 2048 default julia kev
```

History replay selects only current-revision, non-deleted, final human
approvals and declines of plain notes. It excludes edited records because
their historical source content is unavailable. The human action is not sent
to the model. Historical comparison corpora and policy context are not
reconstructed or fabricated; uniqueness remains unknown. The reported
agreement matrix compares the three textual eligibility checks to the
original human disposition. An approval in that matrix is not permission
to publish. Only aggregate counts are printed for historical replay; the
notebook and human decisions remain unchanged.

Human disposition labels alone cannot establish independent criterion-level
TPR/TNR or probability calibration. They are useful retrospective agreement
evidence, but require complete original evidence snapshots and independent
human labels for a true calibration study. Keep automatic decisions off
until calibration is justified.

The 2026-12-03 history replay used 53 plain notes (28 human approvals,
25 human declines) and completed all 159 judgments across the three
lightweight profiles. The original history contained 68 final human
decisions at matching revisions; 15 were edits without the original source
snapshot. None of the 68 decisions had archived native probability judgments
for the decided revision.

| Profile | Human approvals: approve / reject / uncertain | Human declines: approve / reject / uncertain |
| --- | --- | --- |
| Laya | 1 / 4 / 23 | 3 / 3 / 19 |
| Julia | 0 / 24 / 4 | 0 / 14 / 11 |
| Kev | 0 / 0 / 28 | 0 / 0 / 25 |

These are retrospective eligibility-only agreement counts, not a calibrated
accuracy benchmark. In particular, the original human decline can be based
on duplicate evidence or policy not available in the replay. False
rejection signals on human-approved notes and excessive abstention remain
important concerns. This evaluation does not change the production question
pack, thresholds, selected profile, or human decisions.

### Experimental evidence scoping and independent labels

The active reviewer retains question pack v2. The shared evaluation CLI accepts
`--pack v3` for an experimental input-scoping strategy: complete canonical
Requested/Remaining/Next/Evidence notes are divided into criterion-specific
states. Unstructured submissions, source-dependent operations, and custom
policy retain their complete context. The experiment preserves native Noul
probabilities and the existing thresholds; it does not change the saved
reviewer or its automatic-decision settings.

Development diagnostics on 2026-12-03:

- The 12-case, 36-criterion synthetic development suite matched 23, 20,
  and 16 criterion judgments with v3 on Laya, Julia, and Kev, respectively.
  It still produced false pass and false fail signals.
- Historical v3 replay completed 54 notes on each lightweight profile:
  Laya matched 12 and abstained on 37; Julia matched 14 and abstained on
  21; Kev matched none and abstained on all 54. This was a slightly
  different live-history snapshot from the earlier 53-case v2 replay;
  the counts are not a controlled head-to-head comparison.
- Intern completed all six matched synthetic v3 cases with six expected
  verdict matches and two abstentions. Its control probabilities were
  0.979 (true) and 0.063 (false). Its test-owned process was unloaded.
  This verifies the shared interface on Intern, not independent accuracy.

Do not promote an experimental pack or tune thresholds based solely on these
development cases. The model can miss relevant evidence in other fields
when the input is scoped.

For independent criterion-level evaluation, export a private label template
from the current pending queue. This freezes the same current review input
and policy used by the live reviewer, without prior admission verdicts or
human decision history. It does not reconstruct past review context, start a
model, or change the notebook.

```sh
mkdir -p -m 700 ~/.human-review/calibration
node scripts/evaluate-admission-system-one.mjs --prepare-labels ~/.human-review/calibration/labels.json
```

The file is created exclusively (existing files are never overwritten) with
0600 permissions. Keep it outside version control: it contains private project
evidence. Independently label each criterion `pass`, `fail`, or `unknown`
according to the admission policy, without consulting model outputs. Assign
each case to `train`, `dev`, or `test`; keep related obligations together and
reserve test data for the final evaluation. Null labels are not human labels.
Repeat exports into new files to build a sufficiently large corpus. Merge
datasets by unique case ID; duplicate text cannot cross split boundaries.
No automatic approval or decline is performed by the evaluation command.

```sh
node scripts/evaluate-admission-system-one.mjs --dataset ~/.human-review/calibration/labels.json --split dev --pack v2 --vram-mib 2048 --ram-mib 2048 default julia kev
```

Use the same frozen labeled dataset and split with `--pack v3` for a fair
comparison. Supply the appropriate memory allowance for the selected profiles.
Aggregate criterion confusion matrices and TPR/TNR are reported for independently labeled data. Native Brier scores require separate, explicit `questionLabels` booleans; criterion pass/fail is not a proxy for both native questions. Unknown predictions count as misses against definite criterion labels; null or unasked question targets are excluded from binary Brier scoring. New templates also include `familyId`; assign related obligations to one split before any tuning. See [System One investigation](system-one-investigation.md). The command rejects missing labels,
duplicate IDs, split leakage through identical text, and model-identity
changes. A small or partially completed evaluation is not calibration.
Independent human labels and held-out performance remain prerequisites for
calibrated automatic decisions.

### Persistent review groups and project dispatch

Use **Group selected** in Submission Review to create a named review group,
assign selected submissions to an existing group, or remove their membership.
**Manage groups** renames or removes groups without deleting their submissions.
Review groups are independent of project notebook groups; membership does not
change ownership, note content, revision, reviewer probabilities, or review
status. A submission belongs to at most one named review group.

Agents can submit identical eligible note text for registered projects with
`human-review notes review-group-submit <name> <text> --project /repo/a --project /repo/b --operation-id <uuid>`.
One atomic save creates a shared Review group with individual project-owned
proposals. Retry with the same UUID and payload to obtain the existing receipt.
`review-groups`, `review-group-create`, `review-group-assign`,
`review-group-rename`, and `review-group-remove` manage agent groups. Create and assign accept existing note or submission IDs,
including queued, awaiting-human, and revising submissions without changing
their review status, revision, or review history.
Existing saved notes without admission history appear as saved-note references
under All/History, never as new approvals. Original content, ownership, status
and history are unchanged; use ordinary Notepad delivery for saved-note references.
Human-managed group membership remains protected.
`review-group-withdraw <submission-id> <revision> --operation-id <uuid> --scope /repo/a`
withdraws only pending proposals newly created by that batch, preserving history.
The local API credential is shared; the operation ID is a batch reference, not
an independently authenticated agent identity. Legacy submissions require human
reconciliation. Approval, decline and dispatch retain their existing authorization.


The Review groups view supports independently collapsible groups and cards.
In the saved Notepad view, choose a **Saved group** to filter existing notes by
shared Review group membership. The project sidebar, scope picker and project
bulk selection then include only associated projects and their matching notes.
Pending proposals, deleted notes and review-only records are excluded; saved
note references and approved notes retain their current owners. Changing the
saved group resets the project filter and previous batch selection. Whole
notebook move and delete actions remain unavailable during group filtering.

Pagination targets 20 matching submissions, but never splits a group across
pages, including groups larger than 20. The group checkbox selects all
matching, non-deleted members of its group. Removing a project-local notebook
group clears its pending submission destinations without altering Review group
membership; legacy missing local groups publish to the original project
without a notebook group after approval. The selection count includes records
outside the current page. Changed submissions are removed from selection;
review their latest state before selecting them again. Batch approval, decline,
reevaluation, and regeneration are explicit human decisions against individual
revision and evaluation numbers. A failed decision does not undo successful
decisions on other submissions. Regeneration uses each item's existing revision
feedback. Individual card decisions remain available.

Use **Send to projects** on an approved, unchanged notebook note, or select
multiple approved notes and use the selection toolbar. Select recipient
projects for each note independently, or apply a common destination selection
to all notes. Sending does not move or copy the note into another notebook,
change its approval, or execute agent work. Pending, changed, missing, or
unpromoted Issue Inbox records cannot be dispatched from review.

Dispatch validates all requested source versions and registered destinations
before a single durable save. Each destination receives a separate existing
Notepad handoff containing only the assigned note snapshots and original
source ownership and submission references. Repeating the same operation ID
and destination mapping returns its existing receipts, without enqueuing
duplicates. A failed save rolls back the entire dispatch. The confirmation
dialog retries with the same operation ID; after reopening the page, inspect
the existing receipts before initiating another send.

Expanded submission cards show each recipient's handoff ID and pending or
acknowledged status. Acknowledgement means the agent received the handoff,
not that the work was completed. A failed acknowledgement save leaves the
receipt pending. Destination notebooks containing tracked review dispatch
receipts cannot be deleted, preserving the delivery history. The desktop
widget retains its existing individual-action interface.

### Decision contract audit (2026-12-03)

Primary references checked:

- https://docs.typesafe.ai/primitives/noul — the native yes probability and
  the provisional 0.7/0.3 bands.
- https://docs.typesafe.ai/concepts/state — minimal relevant, structured evidence.
- https://docs.typesafe.ai/patterns/fan-out — independent questions in one
  request when they share evidence.
- https://docs.typesafe.ai/patterns/probability-routing — separate policy
  thresholds from model inference and preserve approval boundaries.
- https://docs.typesafe.ai/cookbooks/verify_llm_outputs — separate semantic
  claims from the evidence supporting them.
- https://huggingface.co/blog/ggml-org/decision-models-in-llamacpp — common
  protocol for native models, model-dependent probability cutoffs.
- https://huggingface.co/Cloudflare/clef-flash — typed joint schema decisions.
- https://huggingface.co/internlm/Intern-Decision-4B — local response contract
  and model-specific limits (the installed engine documents 16 questions
  and an 8192-token default limit).
- Installed StartLux 1.1.0 package documentation and `server.py`,
  `prompt.py`, and `readout.py` — named catalog, native Noul readout,
  and exact configured model response. Public pinned repository docs could
  not be retrieved during this audit; use the installed version's contract.
- Installed Jev-Droid README and profile gateway documentation —
  profile discovery, model identity, managed runtime and lifecycle.

Applied local skills: jev, jev-agent, jev-architect (design/current-context/
delivery references), jev-eval (code review and evidence checks), jev-triage
(paired pilot and stable record IDs), jev-documents (inspect original
evidence), and jev-skill-router (existing routing contract). The cloud-key
onboarding and desktop/action execution workflows do not apply to local
review inference. No paid API or private-data upload is needed.

Policy revision 2 corrects paired probability routing without changing the
question pack. It is a conservative composition rule, not a fitted
calibration. The previous policy allowed an opposing probability just under
0.7 to count as absent. The revised policy requires affirmative support and
clear absence of the opposite evidence; values in the middle, or competing
strong signals, defer. No threshold is claimed calibrated for every model.

The existing StartLux v1 4B profile (installed StartLux 1.1.0 engine and
Q4_K_S GGUF) completed the six synthetic development cases using question
pack v2 and policy revision 2: five expected verdicts, three abstentions,
including the ambiguous and injected cases and an unresolved paraphrased
duplicate. The control returned 0.9862 for yes and 0.0083 for no.
The test-owned runtime was unloaded. These are development diagnostics,
not held-out human accuracy.

Clef Flash's staged runtime exposed the temporary `model.gguf` filename
instead of the configured artifact identity. Jev-Droid now passes the
original basename as llama.cpp's `--alias` for staged models. The staged
identity regression, cleanup test, and runtime bootstrap test pass. The
post-fix Clef evaluation returned the exact configured identity and valid
control probabilities (0.9626 yes, 0.0390 no), but the first admission
case failed with HTTP 500. No admission verdicts were scored (0/6);
identity matching has not been relaxed. The test-owned runtime was stopped.
The router checkout contains pre-existing changes and its fix remains
in that working tree.

### Revised-policy follow-up (2026-12-03)

The staged Clef runtime's original HTTP 500 was reproduced in its
llama.cpp log: 623 input tokens exceeded its 512-token physical batch.
The managed router now forwards declared logical and physical batch
sizes to llama.cpp, and the Clef profile has a 1024-token context and
1024-token logical and physical batches. A 2048-token trial successfully
returned the control, but total GPU usage subsequently reached 15454 MiB,
so the 14336 MiB resource guard stopped the admission run. The reduced
configuration subsequently completed all six admission cases, matched
five expected verdicts, and unloaded without leaving a staged file. Other profile settings,
selected reviewer, and memory cap are unchanged.

A second SIGTERM arriving during the staged shell's EXIT cleanup could
interrupt deletion of its temporary GGUF. The runner now ignores further
TERM/INT during cleanup. The repeated-signal test failed before the fix
and passed after it; the post-fix real Clef run stopped without leaving
its staged file. The earlier test-owned orphan was removed only after
checking no process referenced it. Router source and generated CLI are
updated locally; its pre-existing mixed working tree was not committed.

The evaluator accepts `--startup-timeout-ms` (1–300000 ms) for its initial
control, retaining 120000 ms for each admission case and retaining the
production review deadline. Cold staging sometimes exceeds 120 seconds.
Example, after capacity is available:

```sh
node scripts/evaluate-admission-system-one.mjs --startup-timeout-ms 300000 --vram-mib 9216 --ram-mib 10240 clef
node scripts/evaluate-admission-system-one.mjs --startup-timeout-ms 300000 --vram-mib 10240 --ram-mib 4096 intern
```

Matched six-case synthetic diagnostics, question pack v2:

| Profile | Completed | Old policy replay matches | Revised matches | Revised abstentions |
| --- | ---: | ---: | ---: | ---: |
| Laya | 6/6 | 4 | 2 | 4 |
| Julia | 6/6 | 3 | 3 | 0 |
| Kev | 6/6 | 4 | 3 | 5 |
| StartLux | 6/6 | 5 | 5 | 3 |
| Clef | 6/6 | 5 | 5 | 3 |
| Intern | 6/6 | 6 | 5 | 3 |

The old policy was replayed over the same raw probabilities, not a fresh
model run. None of the six completed profiles falsely approved a synthetic
negative/unknown case under either policy. Laya and Kev became more
conservative, at a cost in expected-verdict agreement. Julia, StartLux and Clef
did not change. Intern abstained on a duplicate it previously rejected. Laya's positive control was 0.3958, Julia's 0.5085, and
Kev's 0.9710. Native response validity is not semantic correctness.
Intern's cold resource check declined to load: 9711 MiB used plus 10752 MiB
required (including headroom) exceeded the configured budget. A later retry completed six cases, matched
five, and unloaded. The positive/negative control probabilities were
0.9787 and 0.0631. Clef's controls were 0.9626 and 0.0390. Both new
runs used the same question pack and revised policy. No automatic
decisions, model substitutions, or threshold tuning were performed.

A private frozen template of 25 current pending cases was exported to
`~/.human-review/calibration/labels-20261203.json` (mode 0600). Labels
and splits are deliberately unset. An independent human must assign the
train/dev/test splits and label each criterion before calibration can run.
The export excludes model verdicts and human actions. The real notes and
template are not included in Git. Do not mistake synthetic expected
verdicts, historical agreement, or agent-generated labels for independent
human ground truth.

Verification: 397 Human Review tests passed, lint had 575 warnings and
zero errors, build passed, Deslop clean. Router staged identity/batch,
repeated-signal, staging interruption, bootstrap and managed lifecycle
checks passed. Router's two pre-existing generated-bundle Deslop findings
remain. No unrelated working-tree changes were committed.
