import { requestLocalSystemOne } from "./local-system-one.js";

// Question wording and policy are separate. Probabilities are model evidence,
// not authorization or a calibrated probability of the composed verdict.
const definitions = {
  intent: [
    ["Does the note name a specific user request?", "A quoted or described user request for this task.", "No specific request is stated."],
    ["Does the note explicitly say the task was not requested?", "The note says it is unsolicited or outside the request.", "There is no explicit statement that the task was unsolicited."],
  ],
  unfinished: [
    ["Does the note describe work that still needs to be done?", "An outstanding fix, failure, or deliverable.", "Only finished work, or no outstanding work is described."],
    ["Does the note state that the requested work is already complete?", "The fix is done or all requested work passed.", "The work is still pending or completion is unknown."],
  ],
  actionable: [
    ["Does the note name a concrete next step?", "A specific action such as repairing a parser or rerunning a test.", "No specific next step is stated."],
    ["Does the note explicitly state that no further action is needed?", "No remaining action is needed.", "An action remains or it is unclear what to do."],
  ],
  unique: [
    ["Does submission describe a different obligation from the comparison records?", "The proposed outcome is distinct.", "A comparison record covers the same outcome, or the difference is unclear."],
    ["Does a comparison record cover the same obligation as submission?", "The same unfinished outcome is already represented.", "The records describe different outcomes, or duplication is unclear."],
  ],
};
const threshold = 0.7; // Provisional; retain the existing threshold until calibrated.
const question = ([instructions, yes, no]) => ({ type: "noul", instructions, criteria: { true: yes, false: no } });
const comparisonFields = ["existing", "proposals", "conversations"];
// Bound additional comparison evidence, not the submitted text. Never treat
// omitted records as evidence that the submission is unique.
const comparisonBudgetBytes = 6000;

function emptyComparison(data) {
  return data?.contextTruncated === false && comparisonFields.every(key =>
    Array.isArray(data[key]) && data[key].length === 0);
}

export function systemOneQuestions(custom = "", data) {
  const questions = Object.fromEntries(Object.entries(definitions).filter(([key]) => key !== "unique" || (!emptyComparison(data) && !data?.comparisonSkipped)).flatMap(([key, [positive, negative]]) =>
    [[key + "_yes", question(positive)], [key + "_no", question(negative)]]));
  if (custom.trim()) questions.policy_no = question(["Does submission violate additionalPolicy?", "The proposed work explicitly violates a stated rule.", "No explicit violation is established."]);
  return questions;
}

function validateAnswer(answer) {
  if (answer?.type !== "noul" || !Number.isFinite(answer.noul) || answer.noul < 0 || answer.noul > 1)
    throw new Error("Invalid System One answer");
  return answer.noul;
}

export function decideJudgments(answers, data, custom = "") {
  const probabilities = {};
  for (const key of Object.keys(systemOneQuestions(custom, data))) {
    probabilities[key] = validateAnswer(answers?.[key]);
  }
  const checks = {}, scores = {};
  for (const key of Object.keys(definitions)) {
    if (key === "unique" && data.comparisonSkipped) { checks.unique = "unknown"; continue; }
    if (key === "unique" && emptyComparison(data)) { checks.unique = "pass"; scores.unique = 1; continue; }
    const yes = probabilities[key + "_yes"], no = probabilities[key + "_no"];
    checks[key] = no >= threshold && yes < threshold ? "fail" : yes >= threshold && no < threshold ? "pass" : "unknown";
    scores[key] = checks[key] === "fail" ? no : yes;
  }
  const provenance = "unverified"; // A source note or quoted request is not authorization for a new operation.
  if (data.contextTruncated && checks.unique === "pass") checks.unique = "unknown";
  const policyCheck = !custom.trim() ? undefined : probabilities.policy_no >= threshold ? "fail"
    : probabilities.policy_no <= 0.3 ? "pass" : "unknown";
  const evaluated = { ...checks, ...(policyCheck ? { policy: policyCheck } : {}) };
  if (policyCheck) scores.policy = policyCheck === "fail" ? probabilities.policy_no : 1 - probabilities.policy_no;
  const failed = Object.keys(evaluated).filter(key => evaluated[key] === "fail");
  const unknown = Object.keys(evaluated).filter(key => evaluated[key] === "unknown");
  const verdict = failed.length ? "reject" : unknown.length ? "uncertain" : "approve";
  const confidence = failed.length ? Math.max(...failed.map(key => scores[key])) : unknown.length ? 0 : Math.min(...Object.values(scores));
  const summary = [
    failed.length ? "Failed: " + failed.join(", ") : "",
    unknown.length ? "Needs evidence: " + unknown.join(", ") : "",
    data.comparisonSkipped ? "Comparison evidence is incomplete or exceeds the comparison budget." : "",
    verdict === "approve" ? "All eligibility criteria supported by the supplied evidence." : "",
    provenance === "unverified" ? "User authorization has not been independently verified." : "",
  ].filter(Boolean).join(" ");
  return { verdict, confidence, summary, checks, provenance, ...(policyCheck ? { policyCheck } : {}), judgments: probabilities };
}

export async function runSystemOne(prompt, config, signal, custom = "", runtime) {
  let data;
  try { data = JSON.parse(prompt); } catch { data = { submission: prompt }; }
  if (!data || typeof data.submission !== "string") throw new Error("Invalid System One submission state");
  const comparison = Object.fromEntries(comparisonFields.map(key => [key, data[key]]));
  const comparisonSkipped = data.contextTruncated !== false || !comparisonFields.every(key => Array.isArray(comparison[key])) ||
    Buffer.byteLength(JSON.stringify(comparison)) > comparisonBudgetBytes;
  const evidence = { ...data, comparisonSkipped };
  const questions = systemOneQuestions(custom, evidence);
  const { unique_yes, unique_no, ...eligibility } = questions;
  const state = data.source || custom.trim()
    ? { submission: data.submission, ...(data.source ? { source: data.source.text, operation: data.kind } : {}),
        ...(custom.trim() ? { additionalPolicy: custom } : {}) }
    : data.submission;
  const result = await requestLocalSystemOne(config.model, state, eligibility, signal, runtime);
  // Validate eligibility before requesting independent comparison evidence.
  const answers = { ...result.answers };
  for (const key of Object.keys(eligibility)) validateAnswer(answers[key]);
  if (unique_yes && unique_no) {
    const duplicateResult = await requestLocalSystemOne(config.model, { submission: data.submission, ...comparison },
      { unique_yes, unique_no }, signal, runtime);
    if (duplicateResult.model !== result.model) throw new Error("System One response model changed between judgments");
    answers.unique_yes = duplicateResult.answers?.unique_yes;
    answers.unique_no = duplicateResult.answers?.unique_no;
  }
  return { ...decideJudgments(answers, evidence, custom), decisionModel: result.model, judgmentVersion: 2 };
}
