import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { defaultReviewer, normalizeReviewer, reviewerCredential } from "../../src/notepad/admission/config.js";
import { decideJudgments, runSystemOne, systemOneQuestions } from "../../src/notepad/admission/system-one.js";
import { routeVerdict } from "../../src/notepad/admission/queue.js";

const settings = { automatic: true, approveThreshold: 0.9, rejectThreshold: 0.95 };
const positive = Object.fromEntries(Object.keys(systemOneQuestions()).map(key =>
  [key, { type: "noul", noul: key.endsWith("_yes") ? 0.98 : 0.02 }]));
const submitted = { submission: 'Fix parser\nRequested: "Fix the parser" (conversation ref)\nRemaining: regression failing\nNext: repair parser\nEvidence: test exited 1' };
const empty = { ...submitted, existing: [], proposals: [], conversations: [], contextTruncated: false };

test("local System One is the default and requires no API credential", () => {
  const config = normalizeReviewer({ provider: "system-one", reasoning: "high" });
  assert.deepEqual(config, { provider: "system-one", model: "default", reasoning: "default", baseUrl: "" });
  assert.deepEqual(defaultReviewer, config);
  assert.equal(reviewerCredential(config), undefined);
  assert.throws(() => normalizeReviewer({ provider: "system-one", model: "--help" }), /profile/i);
  assert.throws(() => normalizeReviewer({ provider: "system-one", model: "kev", baseUrl: "https://api.typesafe.ai" }), /local/i);
});

test("eligible supplied evidence and verified provenance are separate", () => {
  const review = decideJudgments(positive, submitted);
  assert.equal(review.verdict, "approve");
  assert.equal(review.provenance, "unverified");
  assert.equal(routeVerdict(review, settings), "awaiting-human");
  const trusted = decideJudgments(positive, { ...submitted, source: { author: "user", text: "Fix parser" } });
  assert.equal(trusted.provenance, "unverified");
  assert.equal(routeVerdict(trusted, settings), "awaiting-human");
});

test("explicit failure rejects; weak or contradictory evidence defers", () => {
  const completed = { ...positive, unfinished_yes: { type: "noul", noul: 0.01 }, unfinished_no: { type: "noul", noul: 0.99 } };
  assert.equal(decideJudgments(completed, submitted).verdict, "reject");
  assert.equal(routeVerdict(decideJudgments(completed, submitted), settings), "decline");
  for (const values of [
    { ...positive, intent_yes: { type: "noul", noul: 0.4 } },
    { ...positive, intent_no: { type: "noul", noul: 0.99 } },
  ]) assert.equal(decideJudgments(values, submitted).verdict, "uncertain");
  assert.equal(decideJudgments(positive, { ...submitted, contextTruncated: true }).checks.unique, "unknown");
});

test("empty complete comparison corpus is unique without a model question", () => {
  const questions = systemOneQuestions("", empty);
  assert.ok(!("unique_yes" in questions));
  assert.ok(!("unique_no" in questions));
  const { unique_yes: _uniqueYes, unique_no: _uniqueNo, ...answers } = positive;
  assert.equal(decideJudgments(answers, empty).checks.unique, "pass");
  assert.throws(() => decideJudgments(answers, { ...empty, contextTruncated: true }), /Invalid System One answer/);
});

test("custom policy is a separate check and cannot hide a baseline failure", () => {
  const review = decideJudgments({ ...positive, policy_no: { type: "noul", noul: 0.99 } }, submitted, "No deployment notes");
  assert.equal(review.policyCheck, "fail");
  assert.equal(review.checks.actionable, "pass");
  assert.equal(review.verdict, "reject");
  assert.equal(routeVerdict(review, settings), "decline");
});

test("missing and malformed typed answers fail closed", () => {
  for (const answers of [{}, { ...positive, intent_yes: { type: "choice", noul: 0.99 } }, { ...positive, intent_yes: { type: "noul", noul: 1.5 } }]) {
    assert.throws(() => decideJudgments(answers, submitted), /Invalid System One answer/);
  }
});

test("local runtime sends one typed request to the selected downloaded model", async t => {
  let calls = 0, healthy = false, fail = false, launches = 0, coldChecks = 0, blocked = true;
  const model = "/models/Kev-0.8B-Q8_0.gguf";
  const input = { ...empty, submission: "The user asked to fix the parser. Regression fails. Repair parser and rerun tests." };
  const server = http.createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/health") {
      res.statusCode = healthy ? 200 : 503;
      return res.end(JSON.stringify({ status: healthy ? "ok" : "loading" }));
    }
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: model }] }));
    assert.equal(req.url, "/v1/systemone");
    assert.equal(req.headers.authorization, undefined);
    calls++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    assert.deepEqual(JSON.parse(Buffer.concat(chunks)), { model, state: input.submission, questions: systemOneQuestions("",input) });
    res.statusCode = fail ? 429 : 200;
    res.end(JSON.stringify({ model, answers: positive, usage: { input_tokens: 100, output_tokens: 0 } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const profile = { name: "kev", runtime: "native", endpoint: "http://127.0.0.1:" + server.address().port, model: "Kev-0.8B-Q8_0.gguf", modelPresent: true, autoStart: true };
  const runtime = {
    discover: async () => [profile],
    beforeLaunch: async () => { coldChecks++; if (blocked) throw new Error("GPU capacity unavailable"); },
    launch: async name => { assert.equal(name, "kev"); healthy = true; launches++; },
  };
  const config = normalizeReviewer({ provider: "system-one", model: "kev" });
  const signal = AbortSignal.timeout(5000);
  await assert.rejects(runSystemOne(JSON.stringify(input), config, signal, "", runtime), /GPU capacity unavailable/);
  assert.equal(launches, 0);
  blocked = false;
  const result = await runSystemOne(JSON.stringify(input), config, signal, "", runtime);
  assert.equal(result.verdict, "approve");
  assert.equal(result.decisionModel, model);
  assert.equal(calls, 1);
  assert.equal(launches, 1);
  fail = true;
  await assert.rejects(runSystemOne(JSON.stringify(input), config, signal, "", runtime), /429/);
  assert.equal(launches, 1);
  assert.equal(coldChecks, 2);
  await assert.rejects(runSystemOne(JSON.stringify(input), config, signal, "", { discover: async () => [{ ...profile, endpoint: "https://api.typesafe.ai" }] }), /loopback/i);
  await assert.rejects(runSystemOne(JSON.stringify(input), config, signal, "", { discover: async () => [{ ...profile, modelPresent: false }] }), /downloaded/i);
});

test("System One test tracks only a server it launched, and releases it after inference failure", async t => {
  const { cleanupSystemOneTest }=await import("../../src/notepad/admission/local-system-one.js");
  let healthy=false, stopped=0;
  const server=http.createServer((req,res)=>{
    res.setHeader("content-type","application/json");
    if(req.url==="/health"){res.statusCode=healthy?200:503;return res.end(JSON.stringify({status:healthy?"ok":"loading"}));}
    if(req.url==="/v1/models")return res.end(JSON.stringify({data:[{id:"test.gguf"}]}));
    res.statusCode=500;res.end("{}");
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const profile={name:"test",runtime:"native",endpoint:"http://127.0.0.1:"+server.address().port,model:"test.gguf",autoStart:true};
  const session={};
  const runtime={discover:async()=>[profile],launch:async()=>{healthy=true;return {stop:async()=>{healthy=false;stopped++;}};},testSession:session};
  await assert.rejects(runSystemOne("synthetic",{model:"test"},AbortSignal.timeout(3000),"",runtime),/500/);
  assert.equal((await cleanupSystemOneTest(session)).status,"unloaded");
  assert.equal(healthy,false);
  assert.equal(stopped,1);
  healthy=true;
  const warm={};
  await assert.rejects(runSystemOne("synthetic",{model:"test"},AbortSignal.timeout(3000),"",{...runtime,testSession:warm}),/500/);
  assert.equal((await cleanupSystemOneTest(warm)).status,"preserved");
  assert.equal(healthy,true);
  assert.equal(stopped,1);
});

test("a user-authored source is not authorization for an agent's proposed edit", () => {
  const review = decideJudgments(positive, { ...submitted, kind: "edit", source: { author: "user", text: "Fix parser" } });
  assert.equal(review.provenance, "unverified");
  assert.equal(routeVerdict(review, settings), "awaiting-human");
});

test("typed requests isolate eligibility from duplicate evidence and preserve raw judgments", async t => {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/health") return res.end(JSON.stringify({status:"ok"}));
    if (req.url === "/v1/models") return res.end(JSON.stringify({data:[{id:"test.gguf"}]}));
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = JSON.parse(Buffer.concat(chunks));
    requests.push(request);
    res.end(JSON.stringify({model:"test.gguf",answers:Object.fromEntries(Object.keys(request.questions).map(key=>[key,positive[key]]))}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const profile={name:"test",runtime:"native",endpoint:"http://127.0.0.1:"+server.address().port,model:"test.gguf",modelPresent:true};
  const runtime={discover:async()=>[profile]};
  const data={...empty,submission:"Fix the requested parser regression. Repair parser and rerun the failing test.",scope:"unnecessary absolute project path",revision:7,existing:[{id:"another",text:"Other task"}]};
  const review=await runSystemOne(JSON.stringify(data),{model:"test"},AbortSignal.timeout(5000),"",runtime);
  assert.equal(requests.length,2);
  assert.equal(requests[0].state,data.submission);
  assert.ok(!("unique_yes" in requests[0].questions));
  assert.ok(Object.values(requests[0].questions).every(q=>q.type==="noul" && q.criteria.true && q.criteria.false));
  assert.deepEqual(requests[1].state,{submission:data.submission,existing:data.existing,proposals:[],conversations:[]});
  assert.deepEqual(Object.keys(requests[1].questions),["unique_yes","unique_no"]);
  assert.equal(review.judgments.intent_yes,positive.intent_yes.noul);
  assert.equal(review.judgments.unique_no,positive.unique_no.noul);
  assert.equal(review.verdict,"approve");
  requests.length=0;
  const oversized={...data,existing:[{id:"huge",text:"x".repeat(10000)}]};
  const abstained=await runSystemOne(JSON.stringify(oversized),{model:"test"},AbortSignal.timeout(5000),"",runtime);
  assert.equal(requests.length,1);
  assert.equal(abstained.checks.unique,"unknown");
  assert.equal(abstained.verdict,"uncertain");
  assert.equal(Object.hasOwn(abstained.judgments,"unique_yes"),false);
  assert.equal(abstained.judgments.intent_yes,positive.intent_yes.noul);
});

test("System One protocol errors retain retryable HTTP status and invalid-output classification", async t => {
  const { reviewFailure } = await import("../../src/notepad/admission/diagnostics.js");
  let status=429;
  const server=http.createServer((req,res)=>{
    res.setHeader("content-type","application/json");
    if(req.url==="/health") return res.end(JSON.stringify({status:"ok"}));
    if(req.url==="/v1/models") return res.end(JSON.stringify({data:[{id:"test.gguf"}]}));
    req.resume();
    res.statusCode=status;
    res.end(JSON.stringify(status===200?{model:"test.gguf",answers:{}}:{}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const runtime={discover:async()=>[{name:"test",endpoint:"http://127.0.0.1:"+server.address().port,model:"test.gguf"}]};
  const invoke=()=>runSystemOne(JSON.stringify(empty),{model:"test"},AbortSignal.timeout(5000),"",runtime);
  await assert.rejects(invoke(),error=>reviewFailure(error).code==="RATE_LIMIT" && reviewFailure(error).status===429);
  status=503;
  await assert.rejects(invoke(),error=>reviewFailure(error).code==="PROVIDER_ERROR");
  status=200;
  await assert.rejects(invoke(),error=>reviewFailure(error).code==="INVALID_OUTPUT");
});

test("evaluation accepts arbitrary configured profiles with a shared resource allowance", async () => {
  const { parseEvaluationArgs } = await import("../../scripts/evaluate-admission-system-one.mjs");
  assert.deepEqual(parseEvaluationArgs(["--vram-mib","2048","--ram-mib","1024","default","julia","kev"]), {
    profiles:["default","julia","kev"], mode:"synthetic", estimate:{vramMiB:2048,ramMiB:1024},
  });
  assert.deepEqual(parseEvaluationArgs(["--history","--vram-mib","10240","future-profile"]), {
    profiles:["future-profile"], mode:"history", estimate:{vramMiB:10240,ramMiB:0},
  });
  assert.throws(()=>parseEvaluationArgs(["intern"]), /vram-mib/);
  assert.throws(()=>parseEvaluationArgs(["--vram-mib","-1","kev"]), /vram-mib/);
});

test("historical replay uses only current-revision human decisions on plain notes and never invents comparison evidence", async () => {
  const { historicalCases, replayVerdict, summarizeReplay } = await import("../../scripts/evaluate-admission-system-one.mjs");
  const record = (action, revision=1, extra={})=>({kind:"note",text:"actual note",revision:1,state:action==="approve"?"published":"declined",
    history:[{actor:"human",action,revision}],...extra});
  const cases=historicalCases({admission:{items:{
    first:record("approve"), second:record("decline"), stale:record("approve",0),
    edit:record("approve",1,{kind:"edit"}), deleted:record("decline",1,{historyDeletedAt:"2026-12-01"}),
    automatic:record("approve",1,{history:[{actor:"reviewer",action:"approve",revision:1}]}),
    pending:record("approve",1,{state:"awaiting-human"}),
  }}});
  assert.equal(cases.length,2);
  assert.deepEqual(cases.map(item=>item.expected),["approve","reject"]);
  assert.equal(cases[0].data.contextTruncated,true);
  assert.equal(cases[0].data.submission,"actual note");
  assert.equal(Object.hasOwn(cases[0].data,"expected"),false);
  assert.equal(replayVerdict({intent:"pass",unfinished:"pass",actionable:"pass",unique:"unknown"}),"approve");
  assert.equal(replayVerdict({intent:"pass",unfinished:"unknown",actionable:"pass",unique:"unknown"}),"uncertain");
  assert.deepEqual(summarizeReplay([{expected:"approve",actual:"reject"},{expected:"approve",actual:"uncertain"},{expected:"reject",actual:"reject"}]),{
    approve:{approve:0,reject:1,uncertain:1},reject:{approve:0,reject:1,uncertain:0},
  });
});

test("complete note evidence is scoped per criterion without losing multiline fields or original comparison text", async t => {
  const requests=[];
  const server=http.createServer(async (req,res)=>{
    res.setHeader("content-type","application/json");
    if(req.url==="/health")return res.end(JSON.stringify({status:"ok"}));
    if(req.url==="/v1/models")return res.end(JSON.stringify({data:[{id:"test.gguf"}]}));
    const chunks=[];
    for await(const chunk of req)chunks.push(chunk);
    const request=JSON.parse(Buffer.concat(chunks));
    requests.push(request);
    res.end(JSON.stringify({model:"test.gguf",answers:Object.fromEntries(Object.keys(request.questions).map(key=>[key,positive[key]]))}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const runtime={discover:async()=>[{name:"test",endpoint:"http://127.0.0.1:"+server.address().port,model:"test.gguf"}]};
  const text="Repair parser\nRequested: Fix parser (request 42).\nRemaining: Parser crashes.\nSecond failure remains.\nNext: Repair handler.\nRerun test.\nEvidence: Test exited 1.";
  const data={...empty,kind:"note",submission:text,existing:[{id:"other",text:"Other work"}]};
  const invoke=(input,custom="")=>runSystemOne(JSON.stringify(input),{model:"test"},AbortSignal.timeout(5000),custom,{...runtime,questionPack:"v3"});
  const baseline=await runSystemOne(JSON.stringify(data),{model:"test"},AbortSignal.timeout(5000),"",runtime);
  assert.equal(baseline.judgmentVersion,2);
  assert.equal(requests.length,2);
  assert.equal(requests[0].state,text);
  requests.length=0;
  const result=await invoke(data);
  assert.deepEqual(requests.map(r=>Object.keys(r.questions)),[
    ["intent_yes","intent_no"],["unfinished_yes","unfinished_no"],["actionable_yes","actionable_no"],["unique_yes","unique_no"],
  ]);
  assert.equal(requests[0].state,"Proposed task: Repair parser\nRequested: Fix parser (request 42).");
  assert.equal(requests[1].state,"Proposed task: Repair parser\nRemaining: Parser crashes.\nSecond failure remains.\nEvidence: Test exited 1.");
  assert.equal(requests[2].state,"Proposed task: Repair parser\nRemaining: Parser crashes.\nSecond failure remains.\nNext: Repair handler.\nRerun test.");
  assert.equal(requests[3].state.submission,text);
  assert.equal(result.judgmentVersion,3);
  assert.equal(result.verdict,"approve");
  assert.equal(result.provenance,"unverified");
  assert.equal(Object.keys(result.judgments).length,8);
  for(const input of [
    {...data,submission:text.replace("Evidence: Test exited 1.","")},
    {...data,submission:text+"\nRequested: contradictory request"},
    {...data,submission:text.replace("Next: Repair handler.\nRerun test.","Next: ")},
    {...data,submission:text.replace("Remaining: Parser crashes.","Remaining: Parser crashes.\n```")},
    {...data,kind:"edit",source:{text:"Previous note",author:"user"}},
    {...data,kind:"message"},
  ]){
    requests.length=0;
    await invoke(input);
    assert.equal(requests.length,2,"Incomplete or source-dependent evidence retains full context");
    assert.equal(typeof requests[0].state==="string"?requests[0].state:requests[0].state.submission,input.submission);
  }
});

test("calibration evaluates independently labeled criteria and retains abstentions", async () => {
  const { loadLabeledCases, calibrationMetrics } = await import("../../scripts/test-support/system-one-calibration.mjs");
  const data={submission:"Fix parser",existing:[],proposals:[],conversations:[],contextTruncated:false};
  const labels={intent:"pass",unfinished:"fail",actionable:"unknown",unique:"pass"};
  const dataset={version:1,cases:[
    {id:"a",split:"dev",data,policy:"",labels},
    {id:"b",split:"test",data:{...data,submission:"Fix export"},policy:"",labels},
  ]};
  const cases=loadLabeledCases(dataset,"dev");
  assert.equal(cases.length,1);
  assert.deepEqual(cases[0].labels,labels);
  assert.throws(()=>loadLabeledCases({...dataset,cases:[...dataset.cases,{...dataset.cases[0],split:"test"}]},"test"),/duplicate/i);
  assert.throws(()=>loadLabeledCases({...dataset,cases:[{...dataset.cases[0],labels:{...labels,intent:null}}]},"dev"),/label/i);
  assert.throws(()=>loadLabeledCases({...dataset,cases:[dataset.cases[0],{...dataset.cases[1],data}]},"test"),/duplicate/i);
  const metrics=calibrationMetrics([
    {labels,questionLabels:{intent_yes:true,intent_no:false,unfinished_yes:false,unfinished_no:true},checks:{intent:"pass",unfinished:"unknown",actionable:"fail",unique:"pass"},judgments:{intent_yes:.8,intent_no:.1,unfinished_yes:.4,unfinished_no:.6}},
    {labels:{...labels,intent:"fail"},questionLabels:{intent_yes:false,intent_no:true},checks:{intent:"pass",unfinished:"fail",actionable:"unknown",unique:"unknown"},judgments:{intent_yes:.9,intent_no:.2}},
  ]);
  assert.equal(metrics.intent.tpr,1);
  assert.equal(metrics.intent.tnr,0);
  assert.equal(metrics.intent.counts.fail.pass,1);
  assert.equal(metrics.unfinished.tnr,.5);
  assert.equal(metrics.unfinished.counts.fail.unknown,1);
  assert.equal(metrics.actionable.counts.unknown.fail,1);
  assert.equal(metrics.unique.probabilities.supports.samples,0);
  assert.equal(metrics.unique.probabilities.supports.brier,null);
  assert.ok(Math.abs(metrics.intent.probabilities.supports.brier-.425)<1e-10);
});

test("label export freezes current review evidence without verdicts or human actions", async () => {
  const { prepareLabelDataset } = await import("../../scripts/test-support/system-one-calibration.mjs");
  const { parseEvaluationArgs } = await import("../../scripts/evaluate-admission-system-one.mjs");
  const item={id:"pending",revision:2,scope:"/project",state:"awaiting-human",kind:"note",text:"Current proposal",review:{verdict:"reject"},history:[{actor:"human",action:"regenerate"}]};
  const previous={id:"done",revision:1,scope:"/project",state:"published",kind:"note",text:"Published proposal"};
  const queue={list:()=>[previous,item],settings:{policy:"Review deployment work"},store:{
    list:()=>[{id:"note",text:"Other open work",status:"pending"}],listReports:()=>[],
  }};
  const before=JSON.stringify(item);
  const snapshot=prepareLabelDataset(queue);
  assert.equal(snapshot.cases.length,1);
  assert.equal(snapshot.cases[0].id,"pending:2");
  assert.equal(snapshot.cases[0].split,null);
  assert.equal(snapshot.cases[0].policy,"Review deployment work");
  assert.deepEqual(snapshot.cases[0].labels,{intent:null,unfinished:null,actionable:null,unique:null,policy:null});
  assert.deepEqual(snapshot.cases[0].data.existing,[{id:"note",text:"Other open work"}]);
  assert.equal(snapshot.cases[0].data.submission,item.text);
  assert.equal(Object.hasOwn(snapshot.cases[0].data,"review"),false);
  assert.equal(Object.hasOwn(snapshot.cases[0].data,"history"),false);
  assert.equal(JSON.stringify(item),before);
  assert.deepEqual(parseEvaluationArgs(["--prepare-labels","/tmp/labels.json"]),{mode:"prepare",file:"/tmp/labels.json"});
  assert.throws(()=>parseEvaluationArgs(["--prepare-labels","/tmp/labels.json","kev"]),/separate/);
  assert.deepEqual(parseEvaluationArgs(["--dataset","labels.json","--split","test","--pack","v3","--vram-mib","2048","kev"]),{
    profiles:["kev"],mode:"labeled",estimate:{vramMiB:2048,ramMiB:0},questionPack:"v3",file:"labels.json",split:"test",
  });
  assert.throws(()=>parseEvaluationArgs(["--dataset","labels.json","--vram-mib","2048","kev"]),/explicit/);
});

test("paired Noul judgments require clear opposing evidence and use the weakest supporting signal", () => {
  const values=(yes,no)=>({...positive,intent_yes:{type:"noul",noul:yes},intent_no:{type:"noul",noul:no}});
  for(const [yes,no] of [[.98,.4],[.4,.98],[.98,.69],[.69,.98],[.8,.8]]) {
    const review=decideJudgments(values(yes,no),submitted);
    assert.equal(review.checks.intent,"unknown");
    assert.equal(review.verdict,"uncertain");
    assert.equal(routeVerdict(review,settings),"awaiting-human");
  }
  const supported=decideJudgments(values(.99,.25),submitted);
  assert.equal(supported.checks.intent,"pass");
  assert.equal(supported.confidence,.75);
  const opposed=decideJudgments(values(.25,.99),submitted);
  assert.equal(opposed.checks.intent,"fail");
  assert.equal(opposed.confidence,.75);
  assert.equal(routeVerdict(opposed,settings),"awaiting-human");
});

test("managed System One profiles without a catalog use the configured identity and validate the typed response", async t => {
  let catalogStatus=404, returnedModel="managed-decision", calls=0, catalog={data:[{id:"other-model"}]};
  const server=http.createServer(async(req,res)=>{
    res.setHeader("content-type","application/json");
    if(req.url==="/health")return res.end(JSON.stringify({status:"ok"}));
    if(req.url==="/v1/models"){res.statusCode=catalogStatus;return res.end(JSON.stringify(catalog));}
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const request=JSON.parse(Buffer.concat(chunks));calls++;
    assert.equal(request.model,"managed-decision");
    res.end(JSON.stringify({model:returnedModel,answers:Object.fromEntries(Object.keys(request.questions).map(key=>[key,positive[key]]))}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const profile={name:"managed-test",endpoint:"http://127.0.0.1:"+server.address().port,model:"managed-decision",runtime:"managed"};
  const invoke=()=>runSystemOne(JSON.stringify(empty),{model:profile.name},AbortSignal.timeout(5000),"",{discover:async()=>[profile]});
  assert.equal((await invoke()).decisionModel,"managed-decision");
  returnedModel="wrong-model";
  await assert.rejects(invoke(),/schema|output/i);
  assert.equal(calls,2);
  catalogStatus=503;
  await assert.rejects(invoke(),/503/);
  catalogStatus=200;
  const { reviewFailure } = await import("../../src/notepad/admission/diagnostics.js");
  await assert.rejects(invoke(),error=>reviewFailure(error).code==="MODEL_NOT_FOUND");
  catalog={models:[{name:"managed-decision",description:"Installed StartLux catalog"}]};
  returnedModel="managed-decision";
  assert.equal((await invoke()).decisionModel,"managed-decision");
  catalog={models:[{name:"other-model"}]};
  await assert.rejects(invoke(),/identity/i);
  catalog={models:[{name:"managed-decision"},{name:"managed-decision"}]};
  await assert.rejects(invoke(),/identity/i);
  catalogStatus=404;profile.runtime="native";
  await assert.rejects(invoke(),/404/);
  assert.equal(calls,3);
});

test("evaluation startup deadline can accommodate a staged cold load without changing review deadlines", async () => {
  const { parseEvaluationArgs } = await import("../../scripts/evaluate-admission-system-one.mjs");
  assert.equal(parseEvaluationArgs(["--vram-mib","9216","--startup-timeout-ms","300000","clef"]).startupTimeoutMs,300000);
  assert.throws(()=>parseEvaluationArgs(["--vram-mib","9216","--startup-timeout-ms","300001","clef"]),/startup-timeout-ms/);
  assert.throws(()=>parseEvaluationArgs(["--vram-mib","9216","--startup-timeout-ms","0","clef"]),/startup-timeout-ms/);
  assert.equal(parseEvaluationArgs(["--vram-mib","2048","kev"]).startupTimeoutMs,undefined);
});
