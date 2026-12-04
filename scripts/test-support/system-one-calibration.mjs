import { createHash } from "node:crypto";
import { buildReviewContext } from "../../src/notepad/admission/reviewer.js";

const outcomes = ["pass", "fail", "unknown"];
const required = ["intent", "unfinished", "actionable", "unique"];
const criteria = entry => entry.policy?.trim() ? [...required, "policy"] : required;
const questionKeys = entry => [...required.flatMap(key=>[key+"_yes",key+"_no"]),...(entry.policy?.trim()?["policy_no"]:[])];
const identity = entry => createHash("sha256").update(entry.data.submission.trim().replace(/\s+/g," ").toLowerCase()).digest("hex");

export function prepareLabelDataset(queue) {
  return {version:1,cases:queue.list()
    .filter(item=>["queued","awaiting-human"].includes(item.state)&&!item.historyDeletedAt)
    .map(item=>{
      const entry={id:item.id+":"+item.revision,split:null,familyId:null,data:JSON.parse(buildReviewContext(queue,item)),policy:queue.settings.policy||""};
      return {...entry,labels:Object.fromEntries(criteria(entry).map(key=>[key,null])),questionLabels:Object.fromEntries(questionKeys(entry).map(key=>[key,null]))};
    })};
}

export function loadLabeledCases(dataset, split) {
  if (dataset?.version!==1 || !Array.isArray(dataset.cases) || !["train","dev","test"].includes(split))
    throw new TypeError("Expected version 1 labeled dataset and train, dev, or test split.");
  const ids=new Set(), texts=new Map(), families=new Map(), selected=[];
  const requireFamilies=dataset.cases.some(entry=>entry&&Object.hasOwn(entry,"familyId"));
  for (const entry of dataset.cases) {
    if (!entry || typeof entry.id!=="string" || !entry.id || typeof entry.data?.submission!=="string" || !entry.data.submission.trim() ||
      typeof entry.policy!=="string" || ![null,"train","dev","test"].includes(entry.split))
      throw new TypeError("Invalid calibration dataset case.");
    const key=identity(entry);
    if (ids.has(entry.id)||(entry.split&&texts.has(key)&&texts.get(key)!==entry.split))
      throw new TypeError("Duplicate calibration case or submission across dataset splits.");
    if(requireFamilies&&entry.split){
      if(typeof entry.familyId!=="string"||!entry.familyId.trim()||
        (families.has(entry.familyId.trim())&&families.get(entry.familyId.trim())!==entry.split))
        throw new TypeError("Every split case requires a family ID confined to one split.");
      families.set(entry.familyId.trim(),entry.split);
    }
    ids.add(entry.id);
    if (entry.split) texts.set(key,entry.split);
    if (entry.split!==split) continue;
    if (!criteria(entry).every(name=>outcomes.includes(entry.labels?.[name])) || Object.keys(entry.labels||{}).some(name=>!criteria(entry).includes(name)))
      throw new TypeError("Every selected case requires independent human criterion labels.");
    if (entry.questionLabels !== undefined && (!entry.questionLabels || typeof entry.questionLabels!=="object" || Array.isArray(entry.questionLabels) ||
      Object.entries(entry.questionLabels).some(([key,value])=>!questionKeys(entry).includes(key)||![true,false,null].includes(value))))
      throw new TypeError("Invalid independent question label.");
    selected.push(entry);
  }
  if (!selected.length) throw new TypeError("Selected calibration split is empty.");
  return selected;
}

function emptyMetric() {
  return {counts:Object.fromEntries(outcomes.map(label=>[label,Object.fromEntries(outcomes.map(result=>[result,0]))])),
    probabilities:{supports:{samples:0,brier:0},opposes:{samples:0,brier:0}}};
}

function recordProbability(metric, probability, target) {
  if (!Number.isFinite(probability)||probability<0||probability>1) return;
  metric.samples++;
  metric.brier+=(probability-target)**2;
}

function recordCriterion(metric,key,label,result,judgments,questionLabels) {
  if (!outcomes.includes(label)||!outcomes.includes(result)) throw new TypeError("Invalid calibration label or prediction.");
  metric.counts[label][result]++;
  // Separate truth targets: absence of support is not evidence of opposition.
  const yes=key+"_yes", no=key+"_no";
  if (typeof questionLabels?.[yes]==="boolean") recordProbability(metric.probabilities.supports,judgments[yes],Number(questionLabels[yes]));
  if (typeof questionLabels?.[no]==="boolean") recordProbability(metric.probabilities.opposes,judgments[no],Number(questionLabels[no]));
}

function finishMetric(metric) {
  const total=row=>Object.values(row).reduce((sum,n)=>sum+n,0);
  const {counts}=metric;
  metric.tpr=total(counts.pass)?counts.pass.pass/total(counts.pass):null;
  metric.tnr=total(counts.fail)?counts.fail.fail/total(counts.fail):null;
  for (const value of Object.values(metric.probabilities)) value.brier=value.samples?value.brier/value.samples:null;
  return metric;
}

export function calibrationMetrics(rows) {
  const metrics={};
  for (const row of rows) {
    for (const [key,label] of Object.entries(row.labels)) {
      const metric=metrics[key]??=emptyMetric();
      recordCriterion(metric,key,label,row.checks[key],row.judgments||{},row.questionLabels);
    }
  }
  return Object.fromEntries(Object.entries(metrics).map(([key,metric])=>[key,finishMetric(metric)]));
}
