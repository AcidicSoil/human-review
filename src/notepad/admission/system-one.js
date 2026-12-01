import { requestLocalSystemOne } from "./local-system-one.js";

const definitions = {
  intent: ["Does the submission describe work covered by an explicit user request in the supplied context?", "Does the context positively show the work is unrelated, speculative or unauthorized?"],
  unfinished: ["Does the submission identify a concrete outcome that remains incomplete?", "Does the submission describe completed work, routine progress or passing checks instead of an unfinished outcome?"],
  actionable: ["Does the submission identify a concrete next action or necessary human decision?", "Is the submission plainly non-actionable, such as a generic reminder or activity log?"],
  unique: ["Is the submitted obligation distinct from existing notes and earlier proposals?", "Does an existing note or earlier proposal already cover the same obligation, excluding the source being edited or reported?"],
};
const threshold = 0.7;
const question = instructions => ({ type: "noul", instructions });

function emptyComparison(data) {
  return data?.contextTruncated === false && ["existing", "proposals", "conversations"].every(key =>
    Array.isArray(data[key]) && data[key].length === 0);
}

export function systemOneQuestions(custom = "", data) {
  const questions = Object.fromEntries(Object.entries(definitions).filter(([key]) => key !== "unique" || !emptyComparison(data)).flatMap(([key, [positive, negative]]) =>
    [[key + "_yes", question(positive)], [key + "_no", question(negative)]]));
  if (custom.trim()) questions.policy_no = question("Does the submission demonstrably violate the additional user admission policy?");
  return questions;
}

export function decideJudgments(answers, data, custom = "") {
  const probabilities = {};
  for (const key of Object.keys(systemOneQuestions(custom, data))) {
    const answer = answers?.[key];
    if (answer?.type !== "noul" || !Number.isFinite(answer.noul) || answer.noul < 0 || answer.noul > 1)
      throw new Error("Invalid System One answer");
    probabilities[key] = answer.noul;
  }
  const checks = {}, scores = {};
  for (const key of Object.keys(definitions)) {
    if (key === "unique" && emptyComparison(data)) { checks.unique = "pass"; scores.unique = 1; continue; }
    const yes = probabilities[key + "_yes"], no = probabilities[key + "_no"];
    checks[key] = no >= threshold && yes < threshold ? "fail" : yes >= threshold && no < threshold ? "pass" : "unknown";
    scores[key] = checks[key] === "fail" ? no : yes;
  }
  const provenance = data.source?.author === "user" ? "verified" : "unverified";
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
    verdict === "approve" ? "All eligibility criteria supported by the supplied evidence." : "",
    provenance === "unverified" ? "User authorization has not been independently verified." : "",
  ].filter(Boolean).join(" ");
  return { verdict, confidence, summary, checks, provenance, ...(policyCheck ? { policyCheck } : {}), judgments: probabilities };
}

export async function runSystemOne(prompt, config, signal, custom = "", runtime) {
  let data;
  try { data = JSON.parse(prompt); } catch { data = { submission: prompt }; }
  const state = { ...data, ...(custom.trim() ? { additionalPolicy: custom } : {}) };
  const result = await requestLocalSystemOne(config.model, state, systemOneQuestions(custom, data), signal, runtime);
  return { ...decideJudgments(result.answers, data, custom), decisionModel: result.model };
}
