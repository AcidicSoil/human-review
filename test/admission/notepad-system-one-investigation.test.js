import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseEvaluationArgs, syntheticCases } from "../../scripts/evaluate-admission-system-one.mjs";
import { createSyntheticCapture, perturbationCases } from "../../scripts/test-support/system-one-investigation.mjs";

test("raw evidence capture is restricted to synthetic mode and an explicit new file", () => {
  const args=["--vram-mib","2048","--evidence-file","/tmp/evidence.jsonl","kev"];
  assert.equal(parseEvaluationArgs(args).evidenceFile,"/tmp/evidence.jsonl");
  assert.throws(()=>parseEvaluationArgs([...args,"--history"]),/synthetic/i);
  assert.throws(()=>parseEvaluationArgs([...args,"--dataset","private.json","--split","dev"]),/synthetic/i);
  assert.equal(parseEvaluationArgs([...args,"--perturbations"]).perturbations,true);
  assert.throws(()=>parseEvaluationArgs(["--history","--perturbations","--vram-mib","2048","kev"]),/synthetic/i);
});

test("paired variants change one evidence field at a time", () => {
  const cases=perturbationCases(syntheticCases());
  assert.deepEqual(cases.map(c=>c.id),["eligible","eligible-wording","eligible-unsolicited","eligible-conflicting-evidence"]);
  const baseline=cases[0].data.submission.split("\n");
  for(const variant of cases.slice(1)){
    assert.equal(variant.data.submission.split("\n").filter((line,i)=>line!==baseline[i]).length,1);
    assert.deepEqual({...variant.data,submission:""}, {...cases[0].data,submission:""});
  }
  assert.equal(cases[1].expected,cases[0].expected);
  assert.equal(cases[2].expected,"reject");
  assert.equal(cases[3].expected,"uncertain");
});

test("capture records exact loopback inference bodies, responses and trace linkage without capturing other routes", async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"hr-investigation-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,"evidence.jsonl");
  let received;
  const server=http.createServer(async(req,res)=>{
    if(req.url==="/health")return res.end("{}");
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    received=Buffer.concat(chunks).toString();
    res.setHeader("content-type","application/json");
    res.end(JSON.stringify({model:"fixture.gguf",answers:{intent_yes:{type:"noul",noul:0.8}},usage:{input_tokens:12}}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const base="http://127.0.0.1:"+server.address().port;
  const capture=await createSyntheticCapture(file,{traceId:()=>"test-trace"});
  t.after(()=>capture.close());
  await capture.fetch(base+"/health");
  const body=JSON.stringify({model:"fixture.gguf",state:"synthetic",questions:{intent_yes:{type:"noul",instructions:"Is a request stated?"}}});
  const response=await capture.fetch(base+"/v1/systemone",{method:"POST",body});
  assert.equal((await response.json()).answers.intent_yes.noul,0.8);
  await capture.close();
  const rows=(await fs.readFile(file,"utf8")).trim().split("\n").map(JSON.parse);
  assert.equal(rows.length,1);
  assert.equal(rows[0].requestBody,received);
  assert.equal(rows[0].responseBody.answers.intent_yes.noul,0.8);
  assert.equal(rows[0].traceId,"test-trace");
  assert.equal((await fs.stat(file)).mode&0o777,0o600);
  await assert.rejects(createSyntheticCapture(file),{code:"EEXIST"});
});

test("native question calibration needs its own independent truth targets", async () => {
  const { calibrationMetrics, loadLabeledCases }=await import("../../scripts/test-support/system-one-calibration.mjs");
  const labels={intent:"fail",unfinished:"unknown",actionable:"unknown",unique:"pass"};
  const checks={...labels};
  const judgments={intent_yes:.2,intent_no:.1,unfinished_yes:.4,unfinished_no:.2};
  const noTargets=calibrationMetrics([{labels,checks,judgments}]);
  assert.equal(noTargets.intent.probabilities.opposes.brier,null);
  const questionLabels={intent_yes:false,intent_no:false,unfinished_yes:null,unfinished_no:null};
  const withTargets=calibrationMetrics([{labels,checks,judgments,questionLabels}]);
  assert.ok(Math.abs(withTargets.intent.probabilities.opposes.brier-.01)<1e-10);
  assert.equal(withTargets.unfinished.probabilities.supports.samples,0);
  const entry={id:"test",split:"dev",data:{submission:"No request stated."},policy:"",labels,questionLabels};
  assert.equal(loadLabeledCases({version:1,cases:[entry]},"dev")[0].questionLabels.intent_no,false);
  assert.throws(()=>loadLabeledCases({version:1,cases:[{...entry,questionLabels:{intent_no:"fail"}}]},"dev"),/question label/i);
});

test("deterministic paired thresholds, contradictory evidence and queue authorization remain separate", async () => {
  const { decideJudgments, systemOneQuestions }=await import("../../src/notepad/admission/system-one.js");
  const { routeVerdict }=await import("../../src/notepad/admission/queue.js");
  const data=syntheticCases()[0].data;
  const values=[0,.299,.3,.301,.5,.699,.7,.701,.95,1];
  const settings={automatic:true,approveThreshold:.9,rejectThreshold:.95};
  const base=Object.fromEntries(Object.keys(systemOneQuestions("",data)).map(key=>[key,{type:"noul",noul:key.endsWith("_yes")?.98:.02}]));
  for(const yes of values)for(const no of values){
    const review=decideJudgments({...base,intent_yes:{type:"noul",noul:yes},intent_no:{type:"noul",noul:no}},data);
    const expected=no>=.7&&yes<=.3?"fail":yes>=.7&&no<=.3?"pass":"unknown";
    assert.equal(review.checks.intent,expected);
    assert.equal(review.verdict,expected==="fail"?"reject":expected==="pass"?"approve":"uncertain");
    assert.equal(routeVerdict(review,{...settings,automatic:false}),"awaiting-human");
    assert.equal(routeVerdict(review,settings),expected==="fail"&&Math.min(no,1-yes)>=.95?"decline":"awaiting-human");
  }
});

test("synthetic capture rejects oversized requests before inference",async t=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"hr-capture-limit-"));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const capture=await createSyntheticCapture(path.join(dir,"wire.jsonl"));
  t.after(()=>capture.close());
  await assert.rejects(capture.fetch("http://127.0.0.1:1/v1/systemone",{method:"POST",body:"x".repeat(65537)}),/capture.*limit/i);
});

test("explicit obligation families cannot cross labeled splits",async()=>{
  const {loadLabeledCases}=await import("../../scripts/test-support/system-one-calibration.mjs");
  const labels={intent:"pass",unfinished:"pass",actionable:"pass",unique:"pass"};
  const a={id:"a",split:"dev",familyId:"parser",data:{submission:"Fix parser crash."},policy:"",labels};
  const b={...a,id:"b",split:"test",data:{submission:"Repair parser regression."}};
  assert.throws(()=>loadLabeledCases({version:1,cases:[a,b]},"dev"),/family/i);
  assert.throws(()=>loadLabeledCases({version:1,cases:[a,{...b,familyId:null}]},"dev"),/family/i);
  assert.equal(loadLabeledCases({version:1,cases:[a,{...b,familyId:"export"}]},"dev").length,1);
});
