import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SERVER_PROTOCOL } from "../src/paths.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const oldServer = [
  'const fs=require("node:fs");',
  'const http=require("node:http");',
  'const path=require("node:path");',
  'const home=process.env.HUMAN_REVIEW_STATE_DIR;',
  'fs.mkdirSync(home,{recursive:true});',
  'const lock=path.join(home,"server.lock");',
  'fs.writeFileSync(lock,String(process.pid),{flag:"wx"});',
  'const app=http.createServer((req,res)=>{',
  'res.setHeader("Content-Type","application/json");',
  'res.end(JSON.stringify({ok:true,pid:process.pid,protocol:32}));',
  '});',
  'app.listen(0,"127.0.0.1",()=>{',
  'fs.writeFileSync(path.join(home,"server.json"),JSON.stringify({pid:process.pid,port:app.address().port,protocol:32,token:"old"}));',
  '});',
  'process.on("exit",()=>{try{if(fs.readFileSync(lock,"utf8")===String(process.pid))fs.unlinkSync(lock)}catch{}});',
  'process.on("SIGTERM",()=>app.close(()=>process.exit(0)));',
].join("\n");

async function awaitRecord(file, predicate) {
  for (let i=0;i<150;i++) {
    try {
      const info=JSON.parse(fs.readFileSync(file,"utf8"));
      if(predicate(info)) return info;
    } catch {}
    await new Promise(resolve=>setTimeout(resolve,40));
  }
  throw new Error("Updated server record never arrived");
}

function cli(cwd, env) {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,["src/cli.js","notes","list"],{cwd,env});
    let stdout="",stderr="";
    child.stdout.on("data",chunk=>stdout+=chunk);
    child.stderr.on("data",chunk=>stderr+=chunk);
    child.on("error",reject);
    child.on("exit",code=>resolve({code,stdout,stderr}));
  });
}

test("the new CLI replaces a verified older protocol server without lock deadlock", async t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"hr-protocol-upgrade-"));
  const stateDir=path.join(directory,"state");
  const env={...process.env,HUMAN_REVIEW_STATE_DIR:stateDir};
  const record=path.join(stateDir,"server.json");
  const outdated=spawn(process.execPath,["-e",oldServer],{env,stdio:"ignore"});
  let replacement;
  t.after(async()=>{
    if(outdated.exitCode===null && outdated.signalCode===null) outdated.kill("SIGTERM");
    if(replacement?.pid) try { process.kill(replacement.pid,"SIGTERM"); } catch {}
    await new Promise(resolve=>setTimeout(resolve,200));
    fs.rmSync(directory,{recursive:true,force:true});
  });
  const previous=await awaitRecord(record,value=>value.protocol===32);
  assert.equal(previous.pid,outdated.pid);
  const result=await cli(root,env);
  assert.equal(result.code,0,result.stderr);
  assert.deepEqual(JSON.parse(result.stdout),[]);
  replacement=await awaitRecord(record,value=>value.protocol===SERVER_PROTOCOL);
  assert.notEqual(replacement.pid,outdated.pid);
  assert.equal(replacement.protocol,SERVER_PROTOCOL);
  assert.ok(replacement.protocol > previous.protocol);
  const base = "http://127.0.0.1:" + replacement.port;
  const headers = { "x-human-review-token": replacement.token };
  const history = await fetch(base + "/api/notepad/admission/776785c3-81d2-47cf-970e-5d59c756434e/history", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{}" });
  assert.equal(history.status, 403);
  assert.match((await history.json()).error, /credential required/i);
  const workspace = await fetch(base + "/api/notepad/workspace", { headers });
  assert.equal(workspace.status, 200);
  assert.ok(Array.isArray((await workspace.json()).projects));
  const opened = await fetch(base + "/api/notepad/open?scope=" + encodeURIComponent(root), { headers });
  assert.equal(opened.status, 200);
  const destination = new URL((await opened.json()).path, base);
  assert.equal(destination.searchParams.get("scope"), root);
  assert.equal(destination.searchParams.get("route"), "notepad");
  const page = await fetch(destination);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /id="workspace-scope-panel"/);
});

test("two CLIs replacing an older server converge on one replacement", async t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"hr-protocol-race-"));
  const stateDir=path.join(directory,"state");
  const env={...process.env,HUMAN_REVIEW_STATE_DIR:stateDir};
  const record=path.join(stateDir,"server.json");
  const outdated=spawn(process.execPath,["-e",oldServer],{env,stdio:"ignore"});
  let replacement;
  t.after(async()=>{
    if(outdated.exitCode===null && outdated.signalCode===null) outdated.kill("SIGTERM");
    if(replacement?.pid) try {process.kill(replacement.pid,"SIGTERM");}catch{}
    await new Promise(resolve=>setTimeout(resolve,200));
    fs.rmSync(directory,{recursive:true,force:true});
  });
  await awaitRecord(record,value=>value.protocol===32);
  const results=await Promise.all([cli(root,env),cli(root,env)]);
  for(const result of results){
    assert.equal(result.code,0,result.stderr);
    assert.deepEqual(JSON.parse(result.stdout),[]);
  }
  replacement=await awaitRecord(record,value=>value.protocol===SERVER_PROTOCOL);
  assert.notEqual(replacement.pid,outdated.pid);
});

test("the detached server stays available after 46 idle minutes and records its shutdown", async t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"hr-idle-persistence-"));
  const stateDir=path.join(directory,"state");
  const env={...process.env,HUMAN_REVIEW_STATE_DIR:stateDir};
  delete env.HUMAN_REVIEW_IDLE_MS;
  delete env.HUMAN_REVIEW_PORT;
  // Run the actual server entrypoint with accelerated housekeeping and clock.
  const prelude="const interval=globalThis.setInterval;const now=Date.now;let offset=0;Date.now=()=>now()+offset;globalThis.setInterval=(fn,ms,...args)=>ms===60000?interval(()=>{offset=46*60000;fn(...args)},20):interval(fn,ms,...args)";
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(prelude),"src/server-entry.js"],{cwd:root,env,stdio:"ignore"});
  const exited=new Promise(resolve=>child.once("exit",(code,signal)=>resolve({code,signal})));
  t.after(async()=>{
    if(child.exitCode===null&&child.signalCode===null)child.kill("SIGTERM");
    await exited;
    fs.rmSync(directory,{recursive:true,force:true});
  });
  const record=await awaitRecord(path.join(stateDir,"server.json"),value=>value.pid===child.pid);
  await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(child.exitCode,null,"Default idle housekeeping must not terminate the server");
  assert.equal((await fetch("http://127.0.0.1:"+record.port+"/health")).status,200);
  if(process.platform!=="win32"){
    child.kill("SIGHUP");
    await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(child.exitCode,null,"Detached server must survive terminal hangup");
    assert.equal((await fetch("http://127.0.0.1:"+record.port+"/health")).status,200);
  }
  child.kill("SIGTERM");
  assert.deepEqual(await exited,{code:0,signal:null});
  const events=fs.readFileSync(path.join(stateDir,"server-lifecycle.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
  assert(events.some(event=>event.event==="started"&&event.pid===record.pid));
  assert(events.some(event=>event.event==="signal"&&event.signal==="SIGTERM"));
  if(process.platform!=="win32")assert(events.some(event=>event.event==="signal"&&event.signal==="SIGHUP"&&event.action==="ignored"));
  assert(events.some(event=>event.event==="exit"&&event.code===0));
  assert(!JSON.stringify(events).includes(record.token));
});

test("explicit idle shutdown remains available and is recorded", async t => {
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),"hr-idle-opt-in-"));
  const env={...process.env,HUMAN_REVIEW_STATE_DIR:directory,HUMAN_REVIEW_IDLE_MS:"1",HUMAN_REVIEW_PORT:"0"};
  const prelude="const interval=globalThis.setInterval;globalThis.setInterval=(fn,ms,...args)=>interval(fn,ms===60000?30:ms,...args)";
  const child=spawn(process.execPath,["--import","data:text/javascript,"+encodeURIComponent(prelude),"src/server-entry.js"],{cwd:root,env,stdio:"ignore"});
  const exited=new Promise(resolve=>child.once("exit",(code,signal)=>resolve({code,signal})));
  t.after(async()=>{
    if(child.exitCode===null&&child.signalCode===null)child.kill("SIGTERM");
    await exited;
    fs.rmSync(directory,{recursive:true,force:true});
  });
  const result=await Promise.race([exited,new Promise(resolve=>setTimeout(()=>resolve(null),2500).unref())]);
  assert.deepEqual(result,{code:0,signal:null});
  const events=fs.readFileSync(path.join(directory,"server-lifecycle.jsonl"),"utf8").trim().split("\n").map(JSON.parse);
  assert(events.some(event=>event.event==="idle-shutdown"&&event.idleMs>1));
  assert(events.some(event=>event.event==="exit"&&event.code===0));
});
