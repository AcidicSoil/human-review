# Local reviewer tracing

Human Review exports OpenTelemetry HTTP protobuf traces to the existing local Phoenix instance. It does not provision infrastructure, change retention, or register global automatic instrumentation. Tracing observes the reviewer and queue; it never chooses providers, authorizes admission, retries inference independently, or changes model ownership.

## Configuration

Tracing is off unless explicitly enabled in the server process environment. The production project is `human-review`; use `human-review-development` for synthetic verification and evaluation.

```sh
HUMAN_REVIEW_TRACING_ENABLED=true \
HUMAN_REVIEW_TRACING_MODE=metadata \
HUMAN_REVIEW_TRACING_PROJECT=human-review \
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:6006/v1/traces \
human-review notes open --scope /path/to/project
```

The server inherits configuration when started. An already-running server must be stopped and started with the intended environment during an approved maintenance window; opening another window does not update its environment. Do not restart while reviews or human decisions are active.

| Mode | Export |
| --- | --- |
| Off (default) | No spans |
| metadata | Provider, hashed model/submission/diagnostic identities, timing, versions, typed verdict/disposition, stage status, failure categories, actual available token counts |
| diagnostic | Metadata plus fixed criterion outcomes, reported scores and bounded native probabilities |
| Any other value | Tracing disabled |

Only numeric loopback HTTP endpoints ending in `/v1/traces` are accepted. Unknown projects, credentials in URLs, query strings, fragments and configured OTLP authentication headers disable tracing. No prompts, completion text, raw exceptions, credentials, private note content, project paths, or raw model identifiers are exported. IDs are SHA-256 digests, not anonymization guarantees. There is no unrestricted content mode; bounded synthetic-only development content is a separate remaining task.

## Trace structure

```mermaid
flowchart TD
  A[Review / connection test / queued submission / evaluation] --> B[Review attempt]
  B --> C[Structured provider inference]
  B --> D[System One decision stages]
  B --> E[Schema validation]
  A --> F[Cleanup and final disposition]
```

Generative attempts are LLM spans; Codex attempts are AGENT spans; native System One stages are DECISION spans. Parent IDs correlate individual inference stages with the review. The local diagnostic JSONL includes `traceId` when enabled. A provider-reported score or decision probability is not an independently calibrated likelihood of correct admission. Model identity and authorization remain separate.

Review traces contain connectivity, structured-output attempt and model-cleanup events. Validation events appear inside the attempt. Cancellation, timeout, failure, resource deferral, and discarded results have distinct outcomes; the queue's actual persisted state is recorded when available. Usage appears only when the provider supplies it. Missing counts are not replaced by estimates.

The SDK queues at most 256 spans in batches of 32; export timeout is one second, processor timeout 1.5 seconds, shutdown flush capped at two seconds. Exports are asynchronous, fail independently of inference, and may be dropped during outages or process termination.

## Verification

```sh
node --test test/admission/notepad-tracing.test.js
HUMAN_REVIEW_TRACING_MODE=metadata node scripts/test-support/verify-review-tracing.mjs
HUMAN_REVIEW_TRACING_MODE=diagnostic node scripts/test-support/verify-review-tracing.mjs
HUMAN_REVIEW_TRACING_ENABLED=true HUMAN_REVIEW_TRACING_MODE=diagnostic \
HUMAN_REVIEW_TRACING_PROJECT=human-review-development \
node scripts/evaluate-admission-system-one.mjs --vram-mib 2048 --ram-mib 2048 kev
```

The smoke script uses an isolated synthetic HTTP provider, intentionally fails its first response, verifies retry and cleanup events through Phoenix's REST API, checks span parentage and actual fixture usage, and checks that private fixture text is absent. The evaluation command uses the real configured native profile and preserves the resource guard. Historical and labeled datasets must remain private; use only metadata/diagnostic fields and an explicitly chosen local evaluation project.

Inspect traces in Phoenix at http://127.0.0.1:6006. For a specific trace ID, query the collector's read API:

```sh
curl -fsSG http://127.0.0.1:6006/v1/projects/human-review-development/spans \
  --data-urlencode "trace_id=TRACE_ID"
```

### Observed evidence, 2026-12-03

- Native Kev: six synthetic evaluation roots, seven linked DECISION spans, all exported with correct parents and trace IDs. Six cases completed; three expected verdicts matched, five abstentions. The test-owned process unloaded. These are synthetic results, not independent model accuracy.
- Native LM Studio Qwen 3.5 4B: actual SDK connection and structured output passed in 46.267 seconds; dedicated test instance unloaded. Trace `c59a54c65d0be325ba0a0c2bb9653837` contains a connection-test root and LLM child with 422 prompt and 5078 completion tokens. Metadata did not contain raw model name, criteria, probabilities, or input/output text.
- Synthetic fixture metadata trace `b4161c4e575787d9880863b94e55ba24` and diagnostic trace `4d3d79412532aec53053d7b0fdb997d9`: three spans each, failed attempt followed by success, actual fixture token count 30.
- Outage and privacy regression uses actual local HTTP OTLP export and actual reviewer requests, not a mock of the tracing function.

Independent human-label calibration, full cross-provider real-model coverage, bounded synthetic content capture, and ordinary production submission trace acceptance remain open.


### Daily server activation, 2026-12-03

The workstation's existing `~/.local/bin/human-review` launcher now defaults to enabled, metadata-only tracing in the `human-review` project, using the existing loopback collector. Explicit environment overrides are retained and the application still rejects unsafe tracing configuration. The original launcher is backed up at `~/.local/state/human-review/launcher-before-phoenix.sh`. Other applications and the collector are unchanged.

The approved restart kept the existing port, preserved both state files byte-for-byte, retained all 101 submissions and left automatic admission disabled. The replacement process was healthy and the Notepad HUD reconnected. The new process environment matches the documented production tracing configuration.

The production project is created lazily on its first exported span. There were no queued submissions at activation and no new production spans yet. Verify the next ordinary submission review, or use the existing reviewer Test Connection control in the Notepad settings. Do not create dummy production submissions or bypass the human-only test control. Check the corresponding diagnostic trace ID against Phoenix's `/v1/projects/human-review/spans` endpoint.

### First production trace, 2026-12-03

The user exercised Test Connection in the normal running HUD. Phoenix returned trace `a981fbc77f24661e6f87b6d36752034e` in the `human-review` project: three correctly linked OK spans (connection-test, review-attempt, system-one-judgment). The native System One reviewer validated structured output on attempt one in 3382 ms, evaluated six decision questions with 336 reported prompt tokens and zero completion tokens, and verified unload in 2860 ms. Metadata mode excluded raw inputs, outputs, model names, criteria and judgment probabilities. Connectivity was not separately probed; inference succeeded. This verifies actual production-process instrumentation, not model accuracy or ordinary queued submission acceptance.
