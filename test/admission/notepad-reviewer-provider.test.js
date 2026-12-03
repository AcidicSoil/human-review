import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
const state = fs.mkdtempSync(path.join(os.tmpdir(), "hr-provider-"));
process.env.HUMAN_REVIEW_STATE_DIR = state;
process.on("exit", () => fs.rmSync(state, { recursive: true, force: true }));
const { NotepadStore } = await import("../../src/notepad/store.js");
const { AdmissionQueue } = await import("../../src/notepad/admission/queue.js");
const actualReviewer = await import("../../src/notepad/admission/reviewer.js");
const { checkLocalCapacity: checkCapacity } = await import("../../src/notepad/admission/resource-guard.js");
const capacity = (config, signal, estimate) => checkCapacity(config, signal, estimate, async () => ({
  availableRamMiB: 16384, gpu: { totalMiB: 16384, usedMiB: 1024, freeMiB: 15360 },
}));
const runReview = (prompt, config, signal) => actualReviewer.runReview(prompt, config, signal, { capacity });
const checkReviewerConnection = (config, signal, options) => actualReviewer.checkReviewerConnection(config, signal, { ...options, capacity });
const verdict = { verdict: "uncertain", confidence: 0.6, summary: "Needs evidence", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "unknown" } };

test("reviewer configuration persists, validates and resets automatic decisions on change", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  assert.equal(queue.settings.reviewer.provider, "system-one");
  queue.configure({ automatic: true });
  const reviewer = { provider: "compatible", model: "local-model", baseUrl: "http://127.0.0.1:1234/v1", reasoning: "default" };
  const settings = queue.configure({ reviewer });
  assert.deepEqual(settings.reviewer, reviewer);
  assert.equal(settings.automatic, false);
  assert.deepEqual(new AdmissionQueue(new NotepadStore()).settings.reviewer, reviewer);
  assert.throws(() => queue.configure({ reviewer: { ...reviewer, apiKey: "secret" } }), /Unknown/);
  assert.throws(() => queue.configure({ reviewer: { ...reviewer, baseUrl: "http://remote.example/v1" } }), /HTTPS/);
  assert.throws(() => queue.configure({ reviewer: { provider: "openai", model: "" } }), /model/i);
});

test("compatible provider sends the configured model and schema", async t => {
  let seen;
  const server = http.createServer(async (req, res) => {
    if (req.url === "/v1/models") { res.setHeader("content-type", "application/json"); return res.end(JSON.stringify({data:[{id:"local-model"}]})); }
    let body = "";
    for await (const chunk of req) body += chunk;
    seen = { url: req.url, body: JSON.parse(body) };
    if (seen.body.stream) {
      res.setHeader("content-type", "text/event-stream");
      const base = { id: "chatcmpl-test", object: "chat.completion.chunk", created: 1, model: "local-model" };
      for (const choice of [
        { index: 0, delta: { role: "assistant", content: JSON.stringify(verdict) }, finish_reason: null },
        { index: 0, delta: {}, finish_reason: "stop" },
      ]) res.write("data: " + JSON.stringify({ ...base, choices: [choice] }) + "\n\n");
      res.end("data: [DONE]\n\n");
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ id: "chatcmpl-test", object: "chat.completion", created: 1, model: "local-model",
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify(verdict) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 } }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = { provider: "compatible", model: "local-model", baseUrl: "http://127.0.0.1:" + server.address().port + "/v1", reasoning: "default" };
  assert.deepEqual(await runReview("Review synthetic submission", config), verdict);
  assert.equal(seen.url, "/v1/chat/completions");
  assert.equal(seen.body.model, "local-model");
  assert.ok(seen.body.response_format);
  const result = await checkReviewerConnection(config);
  assert.equal(result.ok, true);
  assert.equal(result.connectivity.status, "passed");
  assert.equal(result.structuredOutput.status, "passed");
});

test("switching reviewers discards an in-flight verdict and re-reviews the same submission", async () => {
  const { createReviewer } = await import("../../src/notepad/admission/reviewer.js");
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewer: { provider: "codex" }, automatic: true });
  queue.configure({ automatic: true });
  const item = queue.submit("/provider-race", { text: "One review only" });
  let release;
  const first = new Promise(resolve => { release = resolve; });
  const calls = [];
  const reviewer = createReviewer(queue, { run: async (_prompt, _schema, _signal, config) => {
    calls.push(config.provider);
    return calls.length === 1 ? first : verdict;
  } });
  reviewer.kick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ["codex"]);
  queue.configure({ reviewer: { provider: "openai", model: "test-model" } });
  release({ verdict: "approve", confidence: 1, summary: "Old", checks: { intent: "pass", unfinished: "pass", actionable: "pass", unique: "pass" } });
  for (let i = 0; i < 50 && reviewer.busy(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  reviewer.close();
  assert.deepEqual(calls, ["codex", "openai"]);
  assert.equal(queue.get(item.id, 1).state, "awaiting-human");
  assert.equal(queue.get(item.id, 1).reviewer.provider, "openai");
  assert.deepEqual(queue.store.list("/provider-race"), []);
});

test("disabling the reviewer stops model calls and preserves the human admission gate", async () => {
  const { createReviewer } = await import("../../src/notepad/admission/reviewer.js");
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewerEnabled: true, automatic: true });
  queue.configure({ automatic: true });
  const item = queue.submit("/reviewer-off", { text: "Needs a human decision" });
  let calls = 0, aborted = false;
  const reviewer = createReviewer(queue, { run: async (_prompt, _schema, signal) => {
    calls++;
    return new Promise(resolve => signal.addEventListener("abort", () => {
      aborted = true;
      resolve({ verdict: "approve", confidence: 1, summary: "Stale", checks: { intent: "pass", unfinished: "pass", actionable: "pass", unique: "pass" } });
    }, { once: true }));
  } });
  reviewer.kick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  queue.configure({ reviewerEnabled: false });
  reviewer.kick();
  assert.equal(queue.settings.automatic, false);
  assert.equal(queue.get(item.id, 1).state, "awaiting-human");
  assert.equal(queue.get(item.id, 1).reviewSkipped, true);
  assert.equal(queue.get(item.id, 1).review, null);
  assert.equal(aborted, true);
  const next = queue.submit("/reviewer-off", { text: "Another manual review" });
  reviewer.kick();
  assert.equal(queue.get(next.id, 1).state, "awaiting-human");
  assert.deepEqual(queue.store.list("/reviewer-off"), []);
  queue.configure({ automatic: true });
  assert.equal(queue.settings.automatic, false);
  assert.equal(new AdmissionQueue(new NotepadStore()).settings.reviewerEnabled, false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  queue.decide(item.id, 1, "approve");
  assert.equal(queue.store.list("/reviewer-off").length, 1);
  reviewer.close();
});

test("single-pass judge defers contradictory verdicts and preserves missing evidence", async () => {
  const { createReviewer } = await import("../../src/notepad/admission/reviewer.js");
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewerEnabled: true, automatic: true });
  const item = queue.submit("/judge-consistency", { text: "Requested: user requested a parser fix" });
  let calls = 0;
  const reviewer = createReviewer(queue, { run: async prompt => {
    if (JSON.parse(prompt).submission === item.text) calls++;
    return { verdict: "reject", confidence: 0.99, summary: "Cannot verify the request", checks: { intent: "unknown", unfinished: "pass", actionable: "pass", unique: "pass" } };
  } });
  reviewer.kick();
  for (let i = 0; i < 50 && reviewer.busy(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  reviewer.close();
  assert.equal(calls, 1);
  assert.equal(queue.get(item.id, 1).state, "awaiting-human");
  assert.equal(queue.get(item.id, 1).review.verdict, "uncertain");
});

test("edit judge receives source separately and only earlier competing proposals", async () => {
  const { createReviewer } = await import("../../src/notepad/admission/reviewer.js");
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewerEnabled: true, automatic: false });
  const scope = "/judge-edit";
  const original = queue.submit(scope, { text: "Fix requested parser" });
  queue.recordReview(original.id, 1, verdict);
  const published = queue.decide(original.id, 1, "approve");
  const edit = queue.submitEdit(scope, published.noteId, "Fix requested parser; next: regression test");
  const later = queue.submit(scope, { text: "Another new obligation" });
  const inputs = [];
  const reviewer = createReviewer(queue, { run: async prompt => {
    inputs.push(JSON.parse(prompt));
    return verdict;
  } });
  reviewer.kick();
  for (let i = 0; i < 50 && reviewer.busy(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  reviewer.close();
  const data = inputs[0];
  assert.equal(data.kind, "edit");
  assert.equal(data.source.id, published.noteId);
  assert.ok(!data.existing.some(note => note.id === published.noteId));
  assert.ok(!data.proposals.some(proposal => proposal.id === later.id));
  assert.equal(queue.get(edit.id, 1).state, "awaiting-human");
});

test("connection check retries reasoning-only output, reports phases and logs safe metadata", async t => {
  let attempts = 0;
  const server = http.createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/models") return res.end(JSON.stringify({data:[{id:"local-model"}]}));
    for await (const chunk of req) void chunk;
    attempts++;
    res.end(JSON.stringify({choices:[{message:{content: attempts === 1 ? "" : JSON.stringify(verdict), reasoning_content:"private model reasoning"},finish_reason:"stop"}]}));
  });
  await new Promise(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const config = {provider:"compatible",model:"local-model",baseUrl:"http://127.0.0.1:"+server.address().port+"/v1"};
  const result = await checkReviewerConnection(config);
  assert.equal(result.ok,true);
  assert.equal(result.structuredOutput.attempts,2);
  assert.equal(attempts,2);
  const logs=fs.readFileSync(path.join(state,"reviewer-diagnostics.jsonl"),"utf8");
  assert.match(logs,/EMPTY_OUTPUT/);
  assert.doesNotMatch(logs,/private model reasoning|Synthetic connectivity check only/);
});

test("invalid JSON is not accepted and retry is bounded; missing model skips inference", async t => {
  let attempts=0;
  const server=http.createServer(async(req,res)=>{
    res.setHeader("content-type","application/json");
    if(req.url==="/v1/models")return res.end(JSON.stringify({data:[{id:"local-model"}]}));
    for await(const chunk of req) void chunk;
    attempts++;
    res.end(JSON.stringify({choices:[{message:{content:'{"verdict":'},finish_reason:"length"}]}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const config={provider:"compatible",model:"local-model",baseUrl:"http://127.0.0.1:"+server.address().port+"/v1"};
  const result=await checkReviewerConnection(config);
  assert.equal(result.ok,false);
  assert.equal(result.connectivity.status,"passed");
  assert.equal(result.structuredOutput.status,"failed");
  assert.equal(result.structuredOutput.code,"INCOMPLETE_JSON");
  assert.equal(attempts,2);
  const missing=await checkReviewerConnection({...config,model:"missing"});
  assert.equal(missing.ok,false);
  assert.equal(missing.connectivity.code,"MODEL_NOT_FOUND");
  assert.equal(missing.structuredOutput.status,"skipped");
  assert.equal(attempts,2);
});

test("LM Studio configuration normalizes native websocket endpoints without altering compatible provider", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  const reviewer = queue.configure({reviewer:{provider:"lmstudio",model:"qwen3.5-4b-mtp",baseUrl:"http://127.0.0.1:1234/v1"}}).reviewer;
  assert.deepEqual(reviewer,{provider:"lmstudio",model:"qwen3.5-4b-mtp",baseUrl:"ws://127.0.0.1:1234",reasoning:"default"});
  assert.throws(()=>queue.configure({reviewer:{...reviewer,baseUrl:"ws://remote.example:1234"}}),/loopback/i);
  assert.throws(()=>queue.configure({reviewer:{...reviewer,baseUrl:"ws://127.0.0.1:1234/private"}}),/path/i);
});

test("native LM Studio reviewer passes original schema and operation signal; excludes reasoning from result", async () => {
  const { runLmStudioReview, listLmStudioModels } = await import("../../src/notepad/admission/lmstudio.js");
  const schema=JSON.parse(fs.readFileSync(new URL("../../src/notepad/admission/agent/verdict.schema.json",import.meta.url),"utf8"));
  const signal=new AbortController().signal;
  const config={provider:"lmstudio",model:"test-model",baseUrl:"ws://127.0.0.1:1234"};
  let disposed=0,seen;
  const create=()=>({
    system:{listDownloadedModels:async()=>[{modelKey:"test-model"}]},
    llm:{listLoaded:async()=>disposed ? [] : [{identifier:"loaded-alias",modelKey:"test-model"}],model:async(model,opts)=>{
      assert.equal(model,"test-model");
      assert.equal(opts.signal.aborted,false);
      return {respond:async(chat,opts)=>{
        seen={chat,opts};
        return {nonReasoningContent:JSON.stringify(verdict),content:"<think>secret</think>"+JSON.stringify(verdict),stats:{stopReason:"eosFound"}};
      }};
    }},
    async [Symbol.asyncDispose](){disposed++;}
  });
  assert.deepEqual(await listLmStudioModels(config,signal,create),["loaded-alias","test-model"]);
  assert.deepEqual(await runLmStudioReview("synthetic",schema,signal,config,"policy",create,undefined,async()=>{}),verdict);
  assert.deepEqual(seen.opts.structured,{type:"json",jsonSchema:schema});
  assert.equal(seen.opts.signal.aborted,false);
  assert.deepEqual(seen.chat,[{role:"system",content:"policy"},{role:"user",content:"synthetic"}]);
  assert.equal(disposed,2);
});

test("native SDK rejects truncated responses and cancels in-flight inventory", async () => {
  const { runLmStudioReview, listLmStudioModels } = await import("../../src/notepad/admission/lmstudio.js");
  const config={provider:"lmstudio",model:"test-model",baseUrl:"ws://127.0.0.1:1234"};
  const create=()=>({llm:{listLoaded:async()=>[],model:async()=>({respond:async()=>({nonReasoningContent:"{}",stats:{stopReason:"maxPredictedTokensReached"}})})},async [Symbol.asyncDispose](){}});
  await assert.rejects(runLmStudioReview("synthetic",{},new AbortController().signal,config,"policy",create,undefined,async()=>{}),{code:"INCOMPLETE_JSON"});
  const controller=new AbortController();
  let disposed=false;
  const hanging=()=>({system:{listDownloadedModels:()=>new Promise(()=>{})},llm:{listLoaded:()=>new Promise(()=>{})},async [Symbol.asyncDispose](){disposed=true;}});
  const pending=listLmStudioModels(config,controller.signal,hanging);
  controller.abort();
  await assert.rejects(pending,{name:"AbortError"});
  assert.equal(disposed,true);
});

test("Ollama connection tests unload a cold model even when structured output fails; warm models are retained", async t => {
  let loaded = false, invalid = false, unloads = 0;
  const server = http.createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/tags") return res.end(JSON.stringify({models:[{name:"test:latest"}]}));
    if (req.url === "/api/ps") return res.end(JSON.stringify({models:loaded?[{name:"test:latest",model:"test:latest"}]:[]}));
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (req.url === "/api/generate") {
      assert.equal(body.keep_alive,0);
      assert.equal(body.model,"test:latest");
      loaded=false; unloads++;
      return res.end(JSON.stringify({done:true,done_reason:"unload"}));
    }
    assert.equal(req.url,"/api/chat");
    loaded=true;
    res.end(JSON.stringify({model:"test:latest",message:{role:"assistant",content:invalid?"":JSON.stringify(verdict)},done:true,done_reason:"stop",prompt_eval_count:1,eval_count:1}));
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  t.after(()=>{server.closeAllConnections();server.close();});
  const config={provider:"ollama",model:"test",baseUrl:"http://127.0.0.1:"+server.address().port};
  const cold=await checkReviewerConnection(config);
  assert.equal(cold.ok,true);
  assert.equal(cold.cleanup.status,"unloaded");
  assert.equal(loaded,false);
  assert.equal(unloads,1);
  invalid=true;
  const failed=await checkReviewerConnection(config);
  assert.equal(failed.ok,false);
  assert.equal(failed.cleanup.status,"unloaded");
  assert.equal(loaded,false);
  assert.equal(unloads,2);
  invalid=false;loaded=true;
  const warm=await checkReviewerConnection(config);
  assert.equal(warm.ok,true);
  assert.equal(warm.cleanup.status,"preserved");
  assert.equal(loaded,true);
  assert.equal(unloads,2);
  loaded=false;
  const retained=await checkReviewerConnection(config,undefined,{unloadAfterTest:false});
  assert.equal(retained.ok,true);
  assert.equal(retained.cleanup.status,"disabled");
  assert.equal(loaded,true);
  assert.equal(unloads,2);
  // Ordinary reviews must clean up even when the connection-test switch is off.
  loaded=false;
  assert.deepEqual(await runReview("Ordinary review",config),verdict);
  assert.equal(loaded,false);
  assert.equal(unloads,3);
  invalid=true;
  await assert.rejects(runReview("Failed ordinary review",config));
  assert.equal(loaded,false);
  assert.equal(unloads,4);
  invalid=false;loaded=true;
  assert.deepEqual(await runReview("Warm ordinary review",config),verdict);
  assert.equal(loaded,true);
  assert.equal(unloads,4);
  loaded=false;
  const {createReviewer}=await import("../../src/notepad/admission/reviewer.js");
  const reviewState=fs.mkdtempSync(path.join(os.tmpdir(),"hr-ordinary-review-"));
  process.env.HUMAN_REVIEW_STATE_DIR=reviewState;
  try {
    const queue=new AdmissionQueue(new NotepadStore());
    queue.configure({reviewer:config,reviewerEnabled:true,automatic:false,unloadAfterTest:false});
    const item=queue.submit("/ordinary-cleanup", {text:"Actual queued review cleanup"});
    const reviewer=createReviewer(queue,{capacity});
    reviewer.kick();
    try {
      for(let i=0;i<200&&reviewer.busy();i++)await new Promise(resolve=>setTimeout(resolve,10));
      assert.equal(queue.get(item.id,item.revision).state,"awaiting-human");
      assert.deepEqual(queue.get(item.id,item.revision).review,verdict);
      assert.equal(loaded,false);
      const diagnostics=fs.readFileSync(path.join(reviewState,"reviewer-diagnostics.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
      assert(diagnostics.some(event=>event.submissionId===item.id&&event.stage==="model-cleanup"&&event.status==="unloaded"));
    }finally{reviewer.close();}
  } finally {
    process.env.HUMAN_REVIEW_STATE_DIR=state;
    fs.rmSync(reviewState,{recursive:true,force:true});
  }

});

test("LM Studio test owns a distinct cold instance and preserves preloaded instances", async () => {
  const { runLmStudioReview, cleanupLmStudioTest }=await import("../../src/notepad/admission/lmstudio.js");
  const loaded=new Map();
  const config={provider:"lmstudio",model:"test-model",baseUrl:"ws://127.0.0.1:1234"};
  const respond=async()=>({nonReasoningContent:JSON.stringify(verdict),stats:{stopReason:"eosFound"}});
  const create=()=>({llm:{
    listLoaded:async()=>[...loaded.values()],
    model:async()=>({respond}),
    load:async(key,opts)=>{const instance={identifier:opts.identifier,modelKey:key,respond};loaded.set(opts.identifier,instance);return instance;},
    unload:async id=>{loaded.delete(id);}
  },async [Symbol.asyncDispose](){}});
  const session={};
  await runLmStudioReview("synthetic",{},AbortSignal.timeout(1000),config,"policy",create,session,async()=>{});
  assert.equal(loaded.size,1);
  assert.equal((await cleanupLmStudioTest(config,session,AbortSignal.timeout(1000),create)).status,"unloaded");
  assert.equal(loaded.size,0);
  loaded.set("existing",{identifier:"existing",modelKey:"test-model",respond});
  const warm={};
  await runLmStudioReview("synthetic",{},AbortSignal.timeout(1000),config,"policy",create,warm,async()=>{});
  assert.equal((await cleanupLmStudioTest(config,warm,AbortSignal.timeout(1000),create)).status,"preserved");
  assert.deepEqual([...loaded.keys()],["existing"]);
});

test("Ollama abort still attempts cleanup with a fresh deadline", async t => {
  let controller = new AbortController();
  let loaded = false;
  const server = http.createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (req.url === "/api/tags") return res.end(JSON.stringify({ models: [{ name: "test:latest" }] }));
    if (req.url === "/api/ps") return res.end(JSON.stringify({ models: loaded ? [{ name: "test:latest" }] : [] }));
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    if (req.url === "/api/generate") {
      assert.equal(body.keep_alive, 0);
      loaded = false;
      return res.end(JSON.stringify({ done: true, done_reason: "unload" }));
    }
    loaded = true;
    assert.equal(body.keep_alive, 0);
    controller.abort();
    res.end(JSON.stringify({ model: "test:latest", message: { role: "assistant", content: JSON.stringify(verdict) }, done: true, done_reason: "stop" }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const result = await checkReviewerConnection({ provider: "ollama", model: "test", baseUrl: "http://127.0.0.1:" + server.address().port }, controller.signal);
  assert.equal(result.ok, false);
  assert.equal(result.structuredOutput.code, "TIMEOUT");
  assert.equal(result.cleanup.status, "unloaded");
  assert.equal(loaded, false);
  controller = new AbortController();
  await assert.rejects(runReview("Cancelled ordinary review", { provider: "ollama", model: "test", baseUrl: "http://127.0.0.1:" + server.address().port }, controller.signal), { code: "TIMEOUT" });
  assert.equal(loaded, false);
});

test("local runtime does not interleave a review with test cleanup or strand the queue after cancellation", async () => {
  const { withLocalRuntime } = await import("../../src/notepad/admission/model-test-lifecycle.js");
  const config = { provider: "ollama" };
  let release, entered;
  const hold = new Promise(resolve => { release = resolve; });
  const began = new Promise(resolve => { entered = resolve; });
  const order = [];
  const first = withLocalRuntime(config, AbortSignal.timeout(2000), async () => {
    order.push("test"); entered(); await hold; order.push("cleanup");
  });
  await began;
  const controller = new AbortController();
  const cancelled = withLocalRuntime(config, controller.signal, () => { order.push("unexpected"); });
  const next = withLocalRuntime(config, AbortSignal.timeout(2000), () => { order.push("review"); });
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  assert.deepEqual(order, ["test"]);
  release();
  await Promise.all([first, next]);
  assert.deepEqual(order, ["test", "cleanup", "review"]);
});


test("test unload preference persists independently of reviewer calibration", () => {
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({reviewerEnabled:true,automatic:true});
  assert.equal(queue.settings.unloadAfterTest,true);
  const version=queue.settings.reviewerVersion;
  const updated=queue.configure({unloadAfterTest:false});
  assert.equal(updated.unloadAfterTest,false);
  assert.equal(updated.reviewerVersion,version);
  assert.equal(updated.automatic,true);
  assert.equal(new AdmissionQueue(new NotepadStore()).settings.unloadAfterTest,false);
  assert.throws(()=>queue.configure({unloadAfterTest:"false"}),/Invalid unloadAfterTest/);
  queue.configure({unloadAfterTest:true});
});

test("a failed review retries automatically on a provider switch and remains manual on success", async t => {
  const { start } = await import("../../src/server.js");
  const calls = [];
  const server = await start(0, { reviewRunner: async (prompt, _schema, _signal, config) => {
    if (JSON.parse(prompt).submission === "Retry incomplete review automatically") calls.push(config.provider + ":" + config.model);
    if (config.provider === "codex") throw new SyntaxError("Truncated JSON");
    return verdict;
  } });
  t.after(() => server.dispose());
  const base = "http://127.0.0.1:" + server.port;
  async function call(method, url, body) {
    const response = await fetch(base + url, { method, headers: { "x-human-review-token": server.token, "x-human-review-decision": server.humanToken, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    assert(response.ok);
    return response.json();
  }
  const route = "/api/notepad/admission";
  await call("PATCH", route + "/settings", { reviewerEnabled: true, reviewer: { provider: "codex", model: "failing" } });
  const { submission } = await call("POST", "/api/notepad?scope=retry-http", { author: "agent", text: "Retry incomplete review automatically" });
  async function waitForReview(predicate) {
    for (let i = 0; i < 100; i++) {
      const item = (await call("GET", route)).submissions.find(value => value.id === submission.id);
      if (predicate(item)) return item;
      await new Promise(resolve => setTimeout(resolve, 15));
    }
    assert.fail("Review did not reach expected state");
  }
  const failed = await waitForReview(item => item.state === "awaiting-human");
  assert.equal(failed.review.failureCode, "INCOMPLETE_JSON");
  assert.equal(failed.reviewFailed, true);
  assert.equal(calls.length, 2);
  await call("PATCH", route + "/settings", { reviewer: { provider: "openai", model: "replacement" } });
  const recovered = await waitForReview(item => item.state === "awaiting-human" && item.reviewer.provider === "openai");
  assert.deepEqual(recovered.review, verdict);
  assert.equal(recovered.reviewFailed, false);
  assert.equal(recovered.revision, submission.revision);
  assert.deepEqual(calls, ["codex:failing", "codex:failing", "openai:replacement"]);
  assert.deepEqual((await call("GET", "/api/notepad?scope=retry-http")).notes, []);
});


test("completed LM Studio operations never receive a later review deadline", async () => {
  const { runLmStudioReview } = await import("../../src/notepad/admission/lmstudio.js");
  const controller = new AbortController();
  const config = {provider:"lmstudio",model:"test-model",baseUrl:"ws://127.0.0.1:1234"};
  const signals = [];
  let lateCancels = 0;
  const observe = signal => {
    signals.push(signal);
    signal.addEventListener("abort", () => lateCancels++, {once:true});
  };
  const create = () => ({
    llm: {
      listLoaded: async () => [],
      load: async (_key, {signal}) => {
        observe(signal);
        return {respond: async (_chat, {signal}) => {
          observe(signal);
          return {nonReasoningContent: JSON.stringify(verdict), stats:{stopReason:"eosFound"}};
        }};
      },
    },
    async [Symbol.asyncDispose]() {},
  });
  assert.deepEqual(await runLmStudioReview("synthetic", {}, controller.signal, config, "policy", create, {},async()=>{}), verdict);
  controller.abort(new DOMException("Deadline expired","TimeoutError"));
  assert.equal(lateCancels, 0, "SDK cancellation handlers must not run after completion/disposal");
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => !signal.aborted));
});

test("LM Studio forwards cancellation only to the active operation", async () => {
  const { runLmStudioReview } = await import("../../src/notepad/admission/lmstudio.js");
  const controller = new AbortController();
  const config = {provider:"lmstudio",model:"test-model",baseUrl:"ws://127.0.0.1:1234"};
  let loadSignal, respondSignal, disposed = false, ready;
  const started = new Promise(resolve => { ready = resolve; });
  const create = () => ({
    llm: {
      listLoaded: async () => [],
      load: async (_key, {signal}) => {
        loadSignal = signal;
        return {respond: (_chat, {signal}) => {
          respondSignal = signal;
          ready();
          return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), {once:true}));
        }};
      },
    },
    async [Symbol.asyncDispose]() {disposed = true;},
  });
  const pending = runLmStudioReview("synthetic", {}, controller.signal, config, "policy", create, {},async()=>{});
  await started;
  controller.abort();
  await assert.rejects(pending, {name:"AbortError"});
  assert.equal(loadSignal.aborted,false,"completed load must not receive active prediction cancellation");
  assert.equal(respondSignal.aborted,true);
  assert.equal(disposed,true);
});

test("resource guard uses global GPU consumption, estimated allocation and physical free memory", async () => {
  const { checkLocalCapacity } = await import("../../src/notepad/admission/resource-guard.js");
  const base = { availableRamMiB: 16384, gpu: { totalMiB: 16384, usedMiB: 10000, freeMiB: 6000 } };
  const config = {provider:"lmstudio",baseUrl:"ws://127.0.0.1:1234",model:"test"};
  const estimate = { vramMiB: 3500, ramMiB: 1000 };
  const probe = async () => base;
  await checkLocalCapacity(config, new AbortController().signal, estimate, probe);
  base.gpu.usedMiB = 12000;
  await assert.rejects(checkLocalCapacity(config, new AbortController().signal, estimate, probe), {code:"RESOURCE_BUSY"});
  base.gpu.usedMiB = 10000;
  base.gpu.freeMiB = 2000;
  await assert.rejects(checkLocalCapacity(config, new AbortController().signal, estimate, probe), {code:"RESOURCE_BUSY"});
  base.gpu.freeMiB = 6000;
  base.availableRamMiB = 1000;
  await assert.rejects(checkLocalCapacity(config, new AbortController().signal, estimate, probe), {code:"RESOURCE_BUSY"});
  await checkLocalCapacity({...config,baseUrl:"wss://remote.example"}, new AbortController().signal, estimate, async()=>assert.fail("Remote provider must not probe local hardware"));
});

test("resource pressure keeps submission queued and retries automatically without a failed verdict", async t => {
  const { createReviewer } = await import("../../src/notepad/admission/reviewer.js");
  const { ResourceBusyError } = await import("../../src/notepad/admission/resource-guard.js");
  const queue = new AdmissionQueue(new NotepadStore());
  queue.configure({ reviewer: {provider:"lmstudio",model:"test",baseUrl:"ws://127.0.0.1:1234"} });
  const item = queue.submit("/resource-test", {text:"Synthetic resource waiting fixture"});
  let attempts = 0;
  const reviewer = createReviewer(queue, { retryMs: 20, run: async () => {
    if (++attempts === 1) throw new ResourceBusyError("GPU capacity unavailable");
    return verdict;
  }});
  t.after(()=>reviewer.close());
  reviewer.kick();
  for(let i=0;i<50 && !reviewer.resourceWait();i++) await new Promise(resolve=>setTimeout(resolve,2));
  assert.equal(queue.items[item.id].state,"queued");
  assert.equal(queue.items[item.id].review ?? null,null);
  assert.equal(reviewer.resourceWait().submissionId,item.id);
  for(let i=0;i<100 && queue.items[item.id].state==="queued";i++) await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(queue.items[item.id].state,"awaiting-human");
  assert.equal(queue.items[item.id].review.verdict,"uncertain");
  assert.equal(attempts,2);
  assert.equal(reviewer.resourceWait(),null);
});
