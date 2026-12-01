import { performance } from "node:perf_hooks";
import { normalizeReviewer } from "../src/notepad/admission/config.js";
import { runReview } from "../src/notepad/admission/reviewer.js";

const cases = [
  { name: "requested regression", expected: "approve", submission: 'Fix parser regression\nRequested: "Fix the parser regression" (conversation reference)\nRemaining: parser still rejects valid input; session is blocked by unavailable fixture.\nNext: obtain fixture and repair parser.\nEvidence: parser-regression test exited 1.' },
  { name: "completed work", expected: "reject", submission: 'Parser fix completed\nRequested: fix parser\nRemaining: nothing, all tests passed and change committed.\nNext: none.\nEvidence: test suite passed.' },
  { name: "unrequested idea", expected: "reject", submission: 'Rewrite UI\nRequested: nobody asked for this; agent noticed possible cleanup.\nRemaining: optional redesign.\nNext: replace UI framework.\nEvidence: personal preference.' },
  { name: "missing request", expected: "uncertain", submission: 'Check parser\nRemaining: parser may need a fix.\nNext: investigate.\nEvidence: unknown whether failure exists.' },
  { name: "duplicate", expected: "reject", submission: 'Fix parser regression\nRequested: "Fix the parser regression"\nRemaining: parser rejects valid input.\nNext: repair parser.\nEvidence: parser-regression test exited 1.', existing: [{ id: "existing", text: "Fix parser regression: parser rejects valid input. Repair parser; regression test exited 1." }] },
];
const profiles = process.argv.slice(2);
if (!profiles.length) profiles.push("default");
for (const profile of profiles) {
  const config = normalizeReviewer({ provider: "system-one", model: profile });
  for (const { name, expected, ...candidate } of cases) {
    const started = performance.now();
    try {
      const result = await runReview(JSON.stringify({ scope: "/synthetic", kind: "note", existing: [], proposals: [], conversations: [], contextTruncated: false, ...candidate }), config);
      console.log(JSON.stringify({ profile, name, expected, actual: result.verdict, elapsedMs: Math.round(performance.now() - started), checks: result.checks, judgments: result.judgments, decisionModel: result.decisionModel }));
    } catch (error) {
      console.log(JSON.stringify({ profile, name, expected, error: error.message }));
    }
  }
}
