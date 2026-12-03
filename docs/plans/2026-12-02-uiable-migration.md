# Human Review UIAble Migration Implementation Plan

Goal: Migrate Notepad and the desktop review widget incrementally to Tailwind v4, UIAble, Base UI and React. Keep specialized Plate, LOA and checklist editors intact.

Baseline: f61c929; 358 tests; existing UIAble model picker. Work on uiable/workspace-migration. Preserve theme, API/record contracts, user preferences, IDs, feedback drafts, explicit destructive confirmations and the human admission gate. No Preflight, wholesale frontend rewrite, or independent duplicate source of persisted state.

## Tasks

- [x] P00: Tailwind v4 / UIAble registry and model combobox.
- [x] P01: Import needed shared UIAble primitives with source provenance; verify reusable form controls, action variants and accessible labels.
- [x] P02: Settings and form controls; appearance, Notepad, inbox, admission, workflow and views. Preserve existing form validation and persistence. Browser test keyboard and mouse, light/dark theme, provider selection and reviewer disable.
- [x] P03: Shared dialog shell and confirmations; keep revision-bound confirmation, affected-record details, cancellation, in-flight locks and focus return. Test all delete, regenerate, move, report, create and group paths.
- [x] P04: Submission Review; cards, disclosure, search/filter, clipboard, criteria, revision actions, diagnostics. Preserve draft and expanded state across refresh.
- [x] P05: Notepad/Issue Inbox; note cards, Markdown, editing, groups, tags, copy, search, reports and handoffs. Preserve IDs and owner scopes.
- [ ] P06: Workspace/project management/reviews; sidebar, selection ledger, bulk operations, inspectors, filters, saved views and resize. Preserve pending deliveries and stale-record guards.
- [ ] P07: Agent Inbox and Artifacts; conversations, question answers, attachment preview, copy and download. Preserve safe rendering and original data.
- [ ] P08: Desktop review widget; replace Web Awesome only after checking actual Windows host behavior, theme, visibility, minimize, notification, geometry and always-on-top.
- [ ] P09: Remove superseded renderers/styles and unused dependencies; verify packaging, architecture, server upgrade and complete behavior. Reduce existing client tangle and long file, report remaining violations.

For each task: write regression first, run relevant focused tests, implement minimal migration, run affected FHD browser flows and full project check, inspect Deslop, commit. Existing backend is authoritative. Do not mark a task complete on markup-only or unverified work.

## Form migration statechart

Native field value -> render UIAble control -> user edits -> input/change events -> existing persistence handler -> saved/error -> synchronize visual control from native field. Disabled state prevents mutation. Provider changes clear prior model and refresh current inventory. Save errors retain drafts. The bridge is temporary and should be removed once a feature owns its state in React.

## Verified checkpoints

P01/P02: UIAble registry source retrieved for switch, checkbox, select, badge, dialog, alert-dialog, collapsible, tooltip and tabs. Settings uses actual Switch/Select primitives, existing native field values/validation, and registry button variants. All 358 tests, lint (zero errors), build, FHD Settings, LM Studio picker, and workspace capture tests passed. Other imported primitives are staged for later phases; no backend contracts changed.

P03: UIAble Dialog/AlertDialog shells now host the original form DOM via explicit open/close adapters; no mutation or duplicate source of persisted state. Destructive confirmations preserve safe initial focus, cancel events and existing optimistic guards. FHD history test passed regenerate cancellation, duplicate open prevention, backdrop dismissal prevention, Escape, and confirmed linked-note deletion in isolated test state. Workspace capture passed note editing/drafts, report creation, batch move cancellation, project deletion cancellation, group/review/artifact registration dialog open/cancel. Full 358 tests and build passed, zero lint errors. Existing four Deslop violations remain; extra UI-directory violation eliminated by consolidating UI source. Full-screen artifact viewer remains native for P07. Next P04: replace submission card presentation and controls, preserving current disclosure and draft semantics.

P04: Submission Review in the full Notepad workspace uses keyed React cards and actual UIAble Card, Badge, Collapsible, Input, Select, Textarea and Button components. Existing state transitions, revision-bound decisions, history confirmations and API contracts remain authoritative. Expansion keys are submission ID/revision/state; feedback drafts survive search/filter and incoming records; pending actions lock per submission. The desktop widget and unenhanced renderer remain for P08/P09. Real FHD browser regression passed card IDs, criteria, search/filter, focus and draft retention, clipboard transport/fallback, approval, deletion confirmation/cancellation, restore history, regeneration feedback and revision cancellation, with light/dark captures. Settings and workspace capture regressions passed. All 364 tests and build passed; lint 479 warnings, zero errors; same four Deslop findings. Next: P05 Notepad and Issue Inbox.

P05: Notepad and Issue Inbox use actual UIAble Input and Checkbox controls plus shared Card, Badge, Button, Input and Textarea styles on native record markup. Native disclosure, sanitized Markdown, form handlers, IDs, group ownership and persisted state are retained intentionally; the record-controls adapter synchronizes selection and disposes detached roots. Full HD browser checks passed selection/mixed state/keyboard, capture/edit/drafts, ID search, clipboard, report creation/promotion/backlinks, group creation/assignment, saved views, and delete cancellation. P06 owns remaining workspace/project management controls and P09 owns removal of transitional renderers. All 370 tests, build, Settings and Submission Review browser regressions passed. Existing four Deslop findings remain. Additional server fix: default idle shutdown disabled, terminal hangup ignored, bounded lifecycle log added; accelerated detached-server regressions prove idle persistence and explicit opt-in shutdown.
