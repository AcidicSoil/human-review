import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { JSDOM } from "jsdom";
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "hr-artifacts-"));
process.env.HUMAN_REVIEW_STATE_DIR = path.join(directory, "state");
process.on("exit", () => fs.rmSync(directory, {recursive:true,force:true}));
const {start} = await import("../../src/server.js");
const {NotepadStore} = await import("../../src/notepad/store.js");

async function wait(predicate) {
  for(let i=0;i<100;i++) {
    if(predicate())return;
    // Poll sequentially until the DOM reflects the real HTTP response.
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.fail("Artifact UI did not settle");
}

test("registered artifacts page, filter, preserve source and safely serve content", async t => {
  const owner = path.join(directory,"alpha"), other = path.join(directory,"beta");
  fs.mkdirSync(owner); fs.mkdirSync(other);
  const note = new NotepadStore().add(owner,"Review the rollout");
  const md = path.join(owner,"plan.md"), html = path.join(owner,"page.html");
  fs.writeFileSync(md,"# Rollout\n\nCheck the plan.");
  fs.writeFileSync(html,"<h1>Review page</h1><script>window.parent.bad=true</script>");
  const app = await start(0);t.after(()=>app.dispose());
  const base = "http://127.0.0.1:"+app.port;
  const call = (route,method="GET",body,auth=true)=>fetch(base+route,{method,headers:{...(auth?{"x-human-review-token":app.token}:{}),...(body?{"content-type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const api = "/api/notepad/artifacts";
  assert.equal((await call(api,"GET",undefined,false)).status,401);
  assert.equal((await call(api,"POST",{owner:other,file:md,source:{type:"note",id:note.id}})).status,400);
  const registered = await call(api,"POST",{owner,file:md,source:{type:"note",id:note.id}});
  assert.equal(registered.status,201);
  const first = (await registered.json()).artifact;
  assert.equal(first.kind,"Documents");
  const duplicate = await call(api,"POST",{owner,file:md,source:{type:"note",id:note.id}});
  assert.equal((await duplicate.json()).artifact.id,first.id);
  const review = await call("/api/session","POST",{target:html,reviewOwner:owner});
  assert.equal(review.status,200);
  const all = await (await call(api+"?limit=1")).json();
  assert.equal(all.artifacts.length,1);assert.equal(all.total,2);assert.ok(all.nextCursor);
  const rest = await (await call(api+"?limit=1&cursor="+encodeURIComponent(all.nextCursor))).json();
  assert.equal(rest.artifacts.length,1);assert.notEqual(rest.artifacts[0].id,all.artifacts[0].id);
  const filtered = await (await call(api+"?kind=Documents&scope="+encodeURIComponent(owner))).json();
  assert.equal(filtered.artifacts.length,1);
  assert.equal(filtered.artifacts[0].sourceText,"Review the rollout");
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html", import.meta.url), "utf8"), { url: base, runScripts: "outside-only" });
  t.after(() => dom.window.close());
  const win = dom.window;
  const doc = win.document;
  doc.getElementById("artifact-detail").showModal = function () { this.open = true; };
  win.eval(fs.readFileSync(new URL("../../src/notepad/copy-content.js", import.meta.url), "utf8"));
  win.eval(fs.readFileSync(new URL("../../src/notepad/artifacts-client.js", import.meta.url), "utf8"));
  win.hrArtifacts.init({ name: path.basename, request: async (method, route) => (await call(route, method)).json() });
  await win.hrArtifacts.openById(first.id);
  assert.equal(doc.querySelector("#artifact-identifiers code")?.textContent, first.id);
  assert.equal(doc.querySelector("#artifact-identifiers .record-identifier:nth-child(2) code")?.textContent, note.id);
  const copied = [];
  win.fetch = (url, init) => call(url, init?.method || "GET");
  Object.defineProperty(win.navigator, "clipboard", { value: { writeText: async value => copied.push(value) } });
  doc.querySelector("#artifact-identifiers .note-copy-content").click();
  for (let i=0; i<100 && !copied.length; i++) await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(copied, ["# Rollout\n\nCheck the plan."]);
  for (const q of ["  "+first.id.toUpperCase()+"  ",first.id.slice(0,12),note.id,"plan.md"]) {
    const result=await (await call(api+"?q="+encodeURIComponent(q))).json();
    assert.deepEqual(result.artifacts.map(row=>row.id),[first.id],q);
  }
  assert.equal((await (await call(api+"?q="+encodeURIComponent(first.id)+"&scope="+encodeURIComponent(other))).json()).total,0);
  assert.equal((await (await call(api+"?q=no-match-xyz")).json()).total,0);
  assert.equal((await call(api+"/"+first.id+"/content","GET",undefined,false)).status,401);
  const bytes=await call(api+"/"+first.id+"/content");
  assert.equal(bytes.status,200);assert.match(bytes.headers.get("content-disposition"),/^attachment/);
  assert.equal(await bytes.text(),"# Rollout\n\nCheck the plan.");
  assert.equal((await call(api+"/unknown/content")).status,404);
  assert.equal((await call(api+"/"+first.id,"PATCH",{pinned:true,comment:"Check evidence"})).status,200);
  const pins=await (await call(api+"?pinned=1")).json();
  assert.equal(pins.artifacts[0].id,first.id);assert.deepEqual(pins.artifacts[0].comments,["Check evidence"]);
  assert.equal((await call(api+"/"+first.id,"PATCH",{archived:true})).status,200);
  assert.equal((await (await call(api)).json()).total,1);
  assert.equal((await (await call(api+"?archived=1")).json()).total,2);
  const native = await call("/api/session","POST",{target:md,reviewOwner:owner});
  assert.equal(native.status,200);
  const afterOpen = await (await call(api+"?archived=1")).json();
  assert.equal(afterOpen.total,2);
  assert.ok(afterOpen.artifacts.find(item=>item.id===first.id).reviewKey);
  assert.equal((await call(api+"/"+first.id+"/content?thumbnail=1")).status,200);
  assert.equal((await call(api+"?limit=1.5")).status,400);

  assert.equal(new NotepadStore().list(owner)[0].status,"pending");
  fs.unlinkSync(md);fs.symlinkSync(html,md);
  assert.equal((await call(api+"/"+first.id+"/content")).status,409);
});

test("human deletion removes artifact registrations and derived review tiles without deleting originals", async t => {
  const owner = path.join(directory,"delete-owner"), other = path.join(directory,"delete-other");
  fs.mkdirSync(owner); fs.mkdirSync(other);
  const file = path.join(owner,"delete.md"), page = path.join(owner,"review.html");
  fs.writeFileSync(file,"# Keep original"); fs.writeFileSync(page,"<h1>Keep review</h1>");
  const app = await start(0); t.after(()=>app.dispose());
  const base = "http://127.0.0.1:"+app.port, api = "/api/notepad/artifacts";
  const call = (method,route,body,human=true)=>fetch(base+route,{method,headers:{"x-human-review-token":app.token,...(human?{"x-human-review-decision":app.humanToken}:{}),...(body?{"content-type":"application/json"}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const register=async scope=>(await (await call("POST",api,{owner:scope,file})).json()).artifact;
  const first=await register(owner), second=await register(other);
  await call("POST","/api/session",{target:file,reviewOwner:owner});
  await call("POST","/api/session",{target:page,reviewOwner:owner});
  const list=async()=>(await (await call("GET",api+"?archived=1&scope="+encodeURIComponent(owner))).json()).artifacts;
  const review=(await list()).find(row=>row.name==="review.html");
  assert.ok(review.reviewKey);
  assert.equal((await call("DELETE",api+"/"+first.id,undefined,false)).status,403);
  assert.equal((await call("PATCH",api+"/"+first.id,{pinned:true,comment:"Local comment"})).status,200);
  assert.equal((await call("DELETE",api+"/"+first.id)).status,200);
  assert.equal((await call("GET",api+"/"+first.id+"/content")).status,404);
  assert.equal((await list()).some(row=>row.name==="delete.md"),false,"derived review must not reappear");
  assert.equal((await call("GET",api+"/"+second.id)).status,200,"other project attachment survives");
  assert.equal((await call("DELETE",api+"/"+review.id)).status,200);
  assert.deepEqual(await list(),[]);
  assert.equal((await call("GET","/api/notepad/reviews")).status,200);
  assert.equal(fs.readFileSync(file,"utf8"),"# Keep original");
  assert.equal(fs.readFileSync(page,"utf8"),"<h1>Keep review</h1>");
  const again=await register(owner);
  assert.equal(again.id,first.id); assert.equal(again.pinned,false); assert.deepEqual(again.comments,[]);
  assert.equal((await list()).length,1);
  const dom = new JSDOM(fs.readFileSync(new URL("../../src/notepad/index.html",import.meta.url),"utf8"),{url:base,runScripts:"outside-only"});
  t.after(()=>dom.window.close());
  const win=dom.window, doc=win.document, get=id=>doc.getElementById("artifact-"+id);
  for(const dialog of doc.querySelectorAll("dialog")){
    dialog.showModal=function(){this.open=true;};
    dialog.close=function(){this.open=false;this.dispatchEvent(new win.Event("close"));};
  }
  win.eval(fs.readFileSync(new URL("../../src/notepad/copy-content.js",import.meta.url),"utf8"));
  win.eval(fs.readFileSync(new URL("../../src/notepad/artifacts-client.js",import.meta.url),"utf8"));
  let human=false;
  win.hrArtifacts.init({name:path.basename,owners:()=>[owner],roster:()=>{},request:async(method,route,body)=>{
    const response=await call(method,route,body,human), result=await response.json();
    if(!response.ok)throw new Error(result.error);
    return result;
  }});
  await win.hrArtifacts.openById(again.id);
  get("delete-detail").click();
  assert.equal(get("delete").open,true);
  assert.equal(get("delete-name").textContent,"delete.md");
  get("delete-cancel").click();
  assert.equal(get("delete").open,false);
  assert.equal((await list()).length,1);
  const confirm=()=>get("delete-form").dispatchEvent(new win.Event("submit",{bubbles:true,cancelable:true}));
  get("delete-detail").click(); confirm();
  await wait(()=>get("delete-status").textContent.includes("credential"));
  assert.equal(get("delete").open,true);
  assert.equal(get("delete-confirm").disabled,false);
  human=true; confirm();
  await wait(()=>!get("detail").open&&!get("delete").open);
  await wait(()=>get("count").textContent.endsWith(" artifacts"));
  assert.deepEqual(await list(),[]);
  assert.equal(fs.readFileSync(file,"utf8"),"# Keep original");
});
