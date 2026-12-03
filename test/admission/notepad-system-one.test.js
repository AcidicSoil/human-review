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
    assert.deepEqual(JSON.parse(Buffer.concat(chunks)), { model, state: submitted.submission, questions: systemOneQuestions("",empty) });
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
  await assert.rejects(runSystemOne(JSON.stringify(empty), config, signal, "", runtime), /GPU capacity unavailable/);
  assert.equal(launches, 0);
  blocked = false;
  const result = await runSystemOne(JSON.stringify(empty), config, signal, "", runtime);
  assert.equal(result.verdict, "approve");
  assert.equal(result.decisionModel, model);
  assert.equal(calls, 1);
  assert.equal(launches, 1);
  fail = true;
  await assert.rejects(runSystemOne(JSON.stringify(empty), config, signal, "", runtime), /429/);
  assert.equal(launches, 1);
  assert.equal(coldChecks, 2);
  await assert.rejects(runSystemOne(JSON.stringify(empty), config, signal, "", { discover: async () => [{ ...profile, endpoint: "https://api.typesafe.ai" }] }), /loopback/i);
  await assert.rejects(runSystemOne(JSON.stringify(empty), config, signal, "", { discover: async () => [{ ...profile, modelPresent: false }] }), /downloaded/i);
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
  const data={...empty,scope:"unnecessary absolute project path",revision:7,existing:[{id:"another",text:"Other task"}]};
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
