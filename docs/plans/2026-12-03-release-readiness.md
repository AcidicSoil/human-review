# Human Review release readiness

Source obligations: The pending Notepad obligations for Phoenix tracing and System One admission calibration. The LM Studio SDK integration note is marked done. Starting Human Review commit: 172bd83. Router publication verified at e8d44d1. Six profiles completed earlier synthetic diagnostics; those results are not independent accuracy or calibration. The private 25-case label file had zero labels at baseline.

## Execution ledger

| Phase | Work | Acceptance | State |
| --- | --- | --- | --- |
| P00 | Reconcile notes and repository state | No outstanding obligation lost | Verified baseline |
| P01 | Publish router recovery and gateway | Commit, remote ref, native checks | Verified e8d44d1; generated-bundle Deslop debt remains |
| P02 | Freeze evaluation baseline | Reproducible dataset, runtime, model and policy identities | Synthetic source/input/config baseline frozen; independent split and runtime artifact attestation pending |
| P03 | Local Phoenix instrumentation | Real exported review traces and correlation | Verified production connection-test trace; ordinary queued review acceptance pending |
| P04 | Privacy and resilience | Fail closed on unsafe config; bounded export; outage/cancellation do not change review behavior | Metadata/diagnostic and bounded local synthetic capture verified; wider stress pending |
| P05 | Independent labels | Complete labels and disjoint splits | Pending human labels |
| P06 | Compare decision question designs | Matched evaluation across six profiles | 72/72 synthetic baseline; targeted perturbations and causal ablation; independent comparison pending |
| P07 | Calibrate model-specific thresholds | Held-out evidence, error/abstention and uncertainty | Corrected native calibration targets; actual independent calibration pending |
| P08 | Reviewer evidence UI | Real evidence, provenance and trace references | Pending |
| P09 | Lifecycle stress | No lost submissions or orphaned owned runtimes | Pending |
| P10 | Workflow acceptance | Full HD browser, desktop and durable dispatch verification | Pending |
| P11 | Release closure | Quality gates, pushed commits, live runtime and note reconciliation | Pending |

## Ownership and safety

Review execution remains in the existing reviewer and provider adapters. The queue owns admission, version checks and persistence. The model lifecycle owns resource cleanup. Tracing observes these boundaries and cannot authorize a decision. Use one process-local tracer, the existing loopback Phoenix OTLP endpoint and a bounded asynchronous exporter. Do not create another collector, change retention, switch reviewers, or export unrestricted note text, credentials, URLs, or raw exceptions. No independent labels may be fabricated; keep automatic admission provisional.

```mermaid
stateDiagram-v2
    [*] --> Off: disabled or invalid trace configuration
    [*] --> Ready: valid loopback configuration
    Ready --> Running: review or connection test
    Running --> Running: inference attempt / decision stage
    Running --> Completed: validated response and disposition
    Running --> Deferred: resources unavailable
    Running --> Cancelled: cancellation or stale review
    Running --> Failed: provider or validation failure
    Completed --> Ready: close spans and enqueue
    Deferred --> Ready: close spans and enqueue
    Cancelled --> Ready: close spans and enqueue
    Failed --> Ready: close spans and enqueue
    Ready --> [*]: bounded flush on exit
```

Run the smallest affected checks first, then project-native gates. Keep synthetic and independent human-label evidence separate. Record actual verification and any failures before advancing the ledger. Do not mark either pending note complete until its entire obligation is verified.

## Evidence checkpoint

See [local reviewer tracing](../reviewer-tracing.md) for the real Phoenix traces and repeatable smoke commands. The reviewer configuration was preserved. The daily server was restarted with metadata-only tracing on 2026-12-03; its health, HUD connection, process environment and unchanged state files were verified. The first production connection-test trace was verified after the user exercised Test Connection: all three linked spans succeeded, validation passed on attempt one, and the test-owned model unloaded. Ordinary queued submission acceptance remains open. Continue with the evaluation baseline, independent labels and remaining privacy work.

Project gate: 398/398 tests, zero lint errors, build passed. The targeted test and both collector smoke modes passed after the smoke script was moved into the existing test-support directory; Deslop reported zero violations.

See [System One causal investigation](../system-one-investigation.md) for the frozen baseline, failure mechanisms, separate native/application/queue evidence, exact synthetic wire receipts, trace gaps, and independent annotation gate. No production setting changed.
