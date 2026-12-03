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
  assert.equal(trusted.provenance, "verified");
  assert.equal(routeVerdict(trusted, settings), "approve");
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
  let calls = 0, healthy = false, fail = false, launches = 0;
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
    assert.deepEqual(JSON.parse(Buffer.concat(chunks)), { model, state: submitted, questions: systemOneQuestions() });
    res.statusCode = fail ? 429 : 200;
    res.end(JSON.stringify({ model, answers: positive, usage: { input_tokens: 100, output_tokens: 0 } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const profile = { name: "kev", runtime: "native", endpoint: "http://127.0.0.1:" + server.address().port, model: "Kev-0.8B-Q8_0.gguf", modelPresent: true, autoStart: true };
  const runtime = {
    discover: async () => [profile],
    launch: async name => { assert.equal(name, "kev"); healthy = true; launches++; },
  };
  const config = normalizeReviewer({ provider: "system-one", model: "kev" });
  const signal = AbortSignal.timeout(5000);
  const result = await runSystemOne(JSON.stringify(submitted), config, signal, "", runtime);
  assert.equal(result.verdict, "approve");
  assert.equal(result.decisionModel, model);
  assert.equal(calls, 1);
  assert.equal(launches, 1);
  fail = true;
  await assert.rejects(runSystemOne(JSON.stringify(submitted), config, signal, "", runtime), /429/);
  assert.equal(launches, 1);
  await assert.rejects(runSystemOne(JSON.stringify(submitted), config, signal, "", { discover: async () => [{ ...profile, endpoint: "https://api.typesafe.ai" }] }), /loopback/i);
  await assert.rejects(runSystemOne(JSON.stringify(submitted), config, signal, "", { discover: async () => [{ ...profile, modelPresent: false }] }), /downloaded/i);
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
