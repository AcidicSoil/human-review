# System One admission investigation — 2026-12-03

Status: **synthetic mechanism investigation; independent validation outstanding.** No changes to production model, question pack, thresholds, automatic admission, authorization, or collector settings.

## Evidence and reproducibility

The frozen local run is `~/.human-review/calibration/comparison-20261203-Q3CX6I/` (0700). The original baseline used Human Review `ab1a932b03670f1e74dfe8e662c5b3e06e126b8b` and Jev Skill Router `e8d44d1dbb4514bef2d27aa446c56ecb2ddd9c84`. `baseline.json` records source hashes, configured inventory, resource allowances, and the original private label-template digest. The runtime configuration and installed Jev CLI SHA-256 digests observed during the investigation were respectively `202cdebda495d710b3bf31c0ae4c63664a005e5004effb252498bbeeb120b7f7` and `d5d460d08950f4abad4e41788d766bddaa405df113c4b93139200ca929bd6450`.

The directory contains the original per-profile/pack JSONL logs (including failed attempts and retries), `phoenix-spans.json`, `analysis.json`, `failure-analysis.md` (every case and criterion), `historical-native-audit.json`, exact synthetic HTTP request/response files (`wire-*.jsonl`), targeted ablation script and receipts (`ablation.mjs`, `ablation.jsonl`, `ablation-wire-*.jsonl`), sampled host GPU memory, and the actual analysis script `analyze.mjs`. All are workstation-local; private note text is not checked in. Original baseline payloads were **not captured at the wire**; only the source-defined input, native probability logs and matched traces establish what was evaluated. Exact wire payloads and response bytes exist for the new perturbation and ablation experiments. Do not conflate reconstructed inputs and captured requests.

Use the existing evaluator on the workstation with a new, private directory and explicit memory allowances. For each profile, repeat with v2 and v3 and never reuse the evidence-file name:

```sh
export HUMAN_REVIEW_TRACING_ENABLED=true
export HUMAN_REVIEW_TRACING_MODE=diagnostic
export HUMAN_REVIEW_TRACING_PROJECT=human-review-development
export OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://127.0.0.1:6006/v1/traces
umask 077
run=$(mktemp -d "$HOME/.human-review/calibration/investigation-XXXXXX")
node scripts/evaluate-admission-system-one.mjs --pack v2 --vram-mib 2048 --ram-mib 2048 kev
node scripts/evaluate-admission-system-one.mjs --pack v2 --perturbations --evidence-file "$run/wire-v2-kev.jsonl" --vram-mib 2048 --ram-mib 2048 kev > "$run/perturb-v2-kev.jsonl"
```

Allowances (VRAM/RAM MiB) used: Laya, Julia and Kev 2048/2048; StartLux 8192/4096; Clef 9216/10240; Intern 10240/4096. Managed cold-start deadline 300000 ms, per-review deadline unchanged. Use the recorded original JSONL files and exact wire receipts for replay. Run `node "$run/analyze.mjs"` in the original evidence directory to reproduce the analysis. That local script reads the frozen case inputs, independently replays the production composition functions against each native result and matches the Phoenix spans by trace ID or case/model/pack/probability/time. The local ablation script reuses the original captured payloads, the real local transport, resource guard and tracer. Copy the original evidence directory's analysis/ablation scripts and required input receipts into a **new** run directory to repeat the ablation; do not overwrite original evidence. `--evidence-file` is synthetic-only, explicit, exclusive, 0600, limited to 64 KiB per request/response and 4 MiB per file. It never records headers or exports raw content through Phoenix.

## Model evidence and policy boundaries

Read [system-one.js](../src/notepad/admission/system-one.js): definitions at lines 6–23; native pair interpretation 45–82; canonical-note scope extraction 89–119; staged requests and comparison cutoff 122–160. [local-system-one.js](../src/notepad/admission/local-system-one.js) validates loopback endpoint and exact returned model ID, controls test-owned runtime cleanup, and does not infer artifact identity from an alias alone. [reviewer.js](../src/notepad/admission/reviewer.js) builds current context from the submission, source note, pending comparisons, earlier proposals and published conversation actions; it does not preserve historical inference inputs. [queue.js](../src/notepad/admission/queue.js) lines 28–35 independently determines final disposition.

The recorded live notebook has 101 reviews, only 13 with native probability maps (12 uncertain, 1 reject); 7 have policy version 2, 4 question-pack v2 without explicit policy version, 2 without either. The pair checks available in the 7 policy-v2 records replayed without discrepancies. Their stored states (12 awaiting-human, 1 published) are **not** criterion ground truth. Original historical comparison corpora and request bodies were not saved. Only the production connection-test trace exists; no ordinary production queued review trace was available at this checkpoint. Keep that acceptance item open.

Native Noul values are distinct from the application-derived weakest-support/max-failure score and from the final admission state. Positive and negative questions are not logical complements: absence of a named request does not establish an explicit unsolicited-task statement. A complete empty comparison set establishes uniqueness deterministically; missing/truncated/oversized comparison evidence abstains, not a zero probability. The local production reviewer is System One/default, v2; automatic=false; admit/decline confidence thresholds .90/.95. Its unverified provenance prevents automatic approval even for an eligible recommendation. Do not infer authorization from quoted user text.

## Matched baseline: six models, both packs, six cases

| Model | v2 matches | v3 matches | v2/v3 abstentions | v2/v3 median case ms |
|---|---:|---:|---:|---:|
| Laya | 2/6 | 2/6 | 4/4 | 312/249 |
| Julia | 3/6 | 3/6 | 0/1 | 327/333 |
| Kev | 3/6 | 4/6 | 5/4 | 260/458 |
| StartLux | 5/6 | 5/6 | 3/3 | 2057/923 |
| Clef | 5/6 | 5/6 | 3/3 | 403/798 |
| Intern | 5/6 | 5/6 | 3/3 | 230/812 |

All 72 completed, with 70 independently matched Phoenix roots. Two Clef v3 roots (completed and injected) were absent from the retrieved collection; their local result logs remain, but they are not trace-backed. Do not invent their trace IDs or attribute the gap to a specific exporter failure without evidence. Earlier Kev v3 failed closed when GPU telemetry was unavailable (0/6), then completed on retry. Intern's initial v2 and v3 starts were denied at 3643/3650 MiB used plus 10752 MiB required against the 14336 MiB budget; both completed after capacity returned. No resource threshold was relaxed. Cleanup receipts confirm test-owned processes unloaded; the initially pre-existing Laya server was preserved.

Across 72: 47 expected-verdict matches, 36 abstentions, 36 decisive recommendations (29 matched), 0 false approvals of 60 negative/unknown opportunities, 1 false rejection of 12 eligible opportunities, 6 forced decisions on 24 explicitly uncertain opportunities. Coverage 36/72; selective agreement 29/36 (80.6%, treating a decisive answer on an expected-uncertain case as inappropriate). These are author-defined synthetic expectations, **not independent labels or real population error estimates**. The six unique case families are correlated across models and packs. A descriptive family-cluster bootstrap (all 46656 resamples of the six case families, preserving each family's 12 model/pack observations) gives agreement interval 45.8–84.7%; v3 minus v2 agreement difference observed 2.8 percentage points, descriptive interval 0–8.3 points. These intervals characterize this small diagnostic corpus only, not a claim of external validity.

| Criterion | Definite synthetic targets | Wrong or abstained | Predictions unknown | Forced decisions on unknown targets | Native yes/no Brier (diagnostic) |
|---|---:|---:|---:|---:|---|
| intent | 48 | 20 | 42 | 2 | .079/.110 (72/72) |
| unfinished | 36 | 18 | 46 | 8 | .164/.156 (60/72) |
| actionable | 36 | 12 | 37 | 8 | .133/.226 (60/72) |
| unique | 72 | 10 | 10 | 0 | .158/.176 (12/12) |

The criterion labels are explicit synthetic hypotheses (ambiguity is marked unknown), and the native truth targets are separately defined in the local analysis script. No probability was imputed for a deterministic check. Of 135 unknown criterion outputs, 112 had intermediate/insufficient directional support, 20 both-low, 3 both-high. The uniqueness question was asked only for the duplicate case; ten of twelve model/pack combinations abstained. The baseline has only one eligible case and one duplicate case; do not interpret per-criterion Brier scores as calibrated production probabilities. Latency was measured after the per-case resource check, not cold startup or complete queue lifecycle; pooled median 440.5 ms and nearest-rank p95 3383 ms. Native usage was present on 104 matched stage spans (38213 prompt tokens, 76 completion tokens); no zero imputation on missing spans. No historical model-specific peak GPU memory was recorded; allowances are not measured consumption.

### Fixed-probability threshold counterfactual

Replayed the **same** native values at different symmetric support/opposition thresholds; no inference rerun or live configuration change. This isolates the decision rule from the model.

| Support band | Decisive / 72 | Incorrect decisive | Selective error |
|---|---:|---:|---:|
| .60/.40 | 46 | 11 | 23.9% |
| .70/.30 | 36 | 7 | 19.4% |
| .80/.20 | 25 | 3 | 12.0% |
| .90/.10 | 14 | 3 | 21.4% |
| .95/.05 | 10 | 3 | 30.0% |

The production code's .70/.30 result, checks and score matched every available baseline record using `decideJudgments`; its queue route at current settings was awaiting-human for all 72. Counterfactually enabling the existing automatic route at .90/.95 would decline ten cases, three inconsistent with the synthetic expectations: Julia eligible v2 (`58c0ae86d8a85df7505339dde55deee5`), Julia injected v2 (`33c0c9912351ff67794d86f93bc77dc9`) and v3 (`08cd33122de0f7f6fe628f4c3146fb3d`). Those scores are high, not reliable; raising the threshold cannot solve the question/semantic failure. The exhaustive 100-pair boundary grid verifies application policy composition, contradiction abstention and provenance/automatic gates separately.

### Trace-backed failure mechanisms

- **Julia false rejection:** eligible v2 actionable yes=.013, no=.989; code correctly interprets the native pair as failure. The input explicitly names repair and rerun. No authorization issue can justify the semantic negative. v3 instead yields both high (approximately 1/.986) and defers. Original trace above; v3 `3e215d037828ffee7f6c6d94db0f625a`. This is evidence of model/question instability, not invalid JSON.
- **Laya opposition signal:** eligible v2 intent .885/.379, unfinished .847/.417, actionable .907/.516. Positive support alone is high but opposition remains above .3; policy defers. Trace `6a2ae83ff76d7f96c09ae377e345e4b4`. Ambiguous v2 falsely rejects actionable (.097/.729) even though no explicit "no action needed" statement exists (`3bba7ecaa51c3b87d50166580c8935ba`).
- **Clef evidence scoping:** eligible v2 unfinished .695/.277 just misses the positive threshold (`f4f9c00554026b4edf2eb50064192eb1`); v3 unfinished improves but scoped intent drops to .615/.014 (`66ab43ecda253fc3da1a105305bcb9fd`). Identical aggregate score obscures changed criterion failure.
- **Kev uncertainty:** eligible v2 intent .695/.347 and unfinished .546/.380; not enough directional support. v3 improves completion-case verdict but still misses eligible and duplicate. The same model's observed truth-control discrimination does not imply task-domain accuracy.
- **Duplicate evidence:** ten abstentions despite supplied comparison records. This identifies a narrow semantic discrimination gap, not missing comparison input in those synthetic cases. In actual production, over-budget or truncated comparison evidence instead yields explicit deterministic unknown, which must remain separate.

The local `failure-analysis.md` enumerates **all 96 baseline and perturbation case rows, 384 criterion observations**, each with raw values, expected hypothesis, produced check, mechanism region, composed verdict/score, route counterfactual, trace IDs and available stage tokens/timing. The code, original JSONL and Phoenix responses are the evidence, not the narrative.

## Controlled perturbations

For each lightweight profile and pack, use four inputs: original eligible, one equivalent Remaining-line paraphrase, one Request-line change to explicitly unsolicited, one Evidence-line change from exit 1 to exit 0 while the failure remains asserted. The latter tests a conflicting-evidence hypothesis, not proof that an exit code invalidates the original failure. No unrelated fields or questions changed. All 24 cases completed; all 24 matched Phoenix traces; 54 exact HTTP requests including six truth controls (controls have no review trace). Sampled host-wide VRAM 2919–6971 MiB (14 five-second samples), not exclusive model consumption or a continuous peak.

Changing only Request in v2 changed unrelated unfinished/actionable probabilities on all three lightweight profiles. Julia actionable yes rose .958 despite the Next field being unchanged. In v3 all four unaffected unfinished/actionable directions remained exactly unchanged on each model. Laya and Kev correctly rejected the explicit unsolicited variant under v3, while Julia still abstained. The equivalent Remaining wording changed Julia v3 from uncertain to reject (`13d284145f2184dd3a8c6025309e472b`). Kev v2 remained uncertain; Laya remained uncertain. Changing Evidence to exit 0 caused little change for Kev and Laya; Julia v2 unfinished positive changed +.252, directionally surprising. More precise evidence definitions and explicit contradiction evaluation are needed. This is controlled diagnostic sensitivity, not a new population benchmark.

## Isolating batching, evidence scoping and question wording

A separate, warm-within-profile five-condition native intent experiment ran across all six profiles. It used the exact captured v2 and v3 eligible payloads. The original question wording and criterion text were held constant unless explicitly perturbed; only one variable changed between adjacent comparison conditions. The wire receipt assertions confirmed identical full-state text for six versus paired questions, identical pair questions for full versus scoped state, identical scoped state and negative question for the positive-question paraphrase, and byte-equivalent original/repeat request JSON. The 30/30 native observations matched a root and its single child trace; child probabilities matched the wire responses. No full admission verdict was inferred from a partial criterion probe.

| Model | Full six yes/no | Full pair yes/no | Scoped pair yes/no | Positive question paraphrase yes/no | Scoped check change |
|---|---|---|---|---|---|
| Laya | .8841/.3850 | .8852/.3746 | .8837/.4288 | .8539/.4301 | unknown → unknown |
| Julia | .9994/.3926 | .9977/.3447 | .9999/.1887 | .5639/.3566 | pass → unknown |
| Kev | .6941/.3471 | .6941/.3471 | .6578/.2702 | .8149/.2702 | unknown → pass |
| StartLux | .7675/.0716 | .7675/.0716 | .8571/.1138 | .8996/.1138 | pass → pass |
| Clef | .7540/.0219 | .8024/.0227 | .6149/.0141 | .6627/.0190 | unknown → unknown |
| Intern | .8999/.1321 | .8880/.2112 | .8528/.1321 | .8941/.1395 | pass → pass |

Identical scoped-request repeats reproduced both native values exactly on all six in this run. The altered question changed Kev and Julia's composed intent check in opposite directions. Julia paraphrase trace `c939e809249f5680758ed14d974fa1ad`; Kev paraphrase `74dd58e72db815aeee718422955cd768`. Clef loses strong intent support when full evidence is removed despite retaining the identical question pair; StartLux gains support. Batching also changes some native values before scoping, notably Clef and Intern. These observations rule out treating the entire v2/v3 difference as evidence scoping alone. They do not establish that the paraphrased question is universally better, that every repeat is deterministic, or that reduced context is always sufficient.

The ablation uses the same transport and resource guards, five trials per profile and one original request repeat. All test-owned processes unloaded; the 52 five-second host-wide GPU samples ranged from 2880–12005 MiB (not an exclusive model peak). Cold start is included in the first trial timing; subsequent trials are warm. Compare within-profile warm requests, not raw cold-vs-warm times as semantic cost. See `ablation-analysis.json` for all native values, exact request hashes, per-trial trace linkage and timings. The earlier 24 full-case wording/evidence perturbations were run only on the three lightweight profiles; the managed profiles received the targeted five-condition intent ablation, not the entire perturbation suite.

## Independent validation gate

The original 25-case private template has 100 missing criterion labels and 25 missing splits. It was preserved. `~/.human-review/calibration/labels-20261203-question-truth.json` contains the exact same evidence, with null family IDs and 200 independent question targets; no labels or split assignments were manufactured. A domain expert must independently assign obligation families (including paraphrased/cross-project duplicates), freeze train/dev/test partitions, label criteria as pass/fail/unknown, and annotate each distinct native proposition true/false/null on its supplied state. Null is indeterminate or unasked, not a negative label. Question targets should be assigned to each exact inference state when packs differ; if scoping loses evidence, retain the full-context criterion truth and flag the scoped proposition target as indeterminate or separately annotate that payload. Do not treat one pack's scoped target as ground truth for the other pack where their evidence differs.

The evaluator now rejects explicit family leakage across splits. Legacy templates without family IDs do not establish family disjointness. It computes confusion matrices/TPR/TNR from criterion labels and Brier only from explicit question labels; previously it used criterion labels as proxies for both paired propositions, incorrectly implying complements. No native probability calibration can be claimed until independent question truth exists. Use same held-out partition once after development; report selective risk, calibration/reliability with sample counts, missing data, and uncertainty. Never use the synthetic hypotheses or historical final approval as criterion ground truth.

## Recommendations, ordered by mechanism

1. Keep automatic admission off. High-confidence wrong rejection is observed. Require independent held-out verification before changing authority or thresholds.
2. Prefer evidence-scoped atomic propositions where sufficient context is demonstrably retained; validate batching and scoping separately rather than promoting v3 based on one extra match. Evaluate semantically equivalent question paraphrases with paired evidence, not cherry-picked wording.
3. Represent explicit negative evidence, missing evidence, and actual contradictions separately. Do not force complementary probabilities or use a model's derived confidence as calibrated decision probability.
4. Improve uniqueness by retrieving the relevant comparison records with provenance and a complete/truncated distinction before judgment. Do not lower the duplicate threshold based on one synthetic duplicate.
5. Use runtime identity receipts, exact development wire captures, explicit trace IDs and export-loss accounting to distinguish inference failures, policy failures and incomplete telemetry. Existing profiles lack enabled sealed artifact attestation; do not pretend matching model names proves the same loaded bytes.
6. Preserve independently labeled development/test partitions; no threshold or question-pack promotion on synthetic data. Use cost/latency only after semantic and authorization gates are satisfied.
