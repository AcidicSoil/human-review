import {spawn} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url)).replace(/\/$/,'');
const temp=await mkdtemp(join(tmpdir(),'hr-workspace-browser-'));
process.env.HUMAN_REVIEW_STATE_DIR=join(temp,'state');
const {NotepadStore}=await import(root+'/src/notepad/store.js');
const {start}=await import(root+'/src/server.js');
const store=new NotepadStore();
const other=join(temp,"pab");
await mkdir(other);
for(const owner of ['/projects/human-review','/projects/pinchtab-profile-manager','/projects/abpt',other,'/work/human-review','/projects/stackforge']){
 for(let i=1;i<=4;i++)store.add(owner,'Review '+owner.split('/').at(-1)+' task '+i+'\n\nPreserve project ownership and verify changes.');
}
let app=await start(0);
const chrome=spawn(process.env.CHROME_BIN || '/usr/bin/google-chrome',['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+join(temp,'chrome'),'--window-size=1920,1080','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let ws;
try{
 let port;for(let i=0;i<100;i++){try{port=(await readFile(join(temp,'chrome/DevToolsActivePort'),'utf8')).split('\n')[0];break}catch{await sleep(80)}}
 assert(port);
 const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
 let seq=0;const pending=new Map(),errors=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.reject(Error(m.error.message)):p.resolve(m.result)}else if(m.method==='Runtime.exceptionThrown'||m.method==='Log.entryAdded'&&m.params.entry.level==='error')errors.push(m.params)};
 const c=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 const ev=async expression=>{const r=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const click=async sel=>{const [x,y]=await ev('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await c('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await c('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})};
 await c('Page.enable');await c('Runtime.enable');await c('Log.enable');await c('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
 await c('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/notepad/'+app.viewToken+'?scope='+encodeURIComponent('/projects/human-review')+'&route=workspace'});
 for(let i=0;i<80;i++){if(await ev('document.querySelectorAll("[data-workspace-record]").length===24'))break;await sleep(75)}
 assert.equal(await ev('document.querySelectorAll("[data-workspace-record]").length'),24);
 const dimensions=await ev('(()=>{const box=s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.width,r.height]};return {viewport:[innerWidth,innerHeight],document:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],sidebar:box(".workspace-sidebar"),list:box(".workspace-aggregate-list"),inspector:box(".workspace-inspector")}})()');
 assert.deepEqual(dimensions.viewport,dimensions.document);
 console.log(JSON.stringify(dimensions));
 await click('#workspace-capture');
 assert.equal(await ev('document.querySelector("#workspace-note-owner").value'), '');
 assert.equal(await ev('document.querySelector("#workspace-note-text").disabled'), true);
 const owner = '/projects/human-review';
 const choose=async value=>ev('(()=>{const e=document.querySelector("#workspace-note-owner");e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("change"));})()');
 const type=async text=>{await click('#workspace-note-text');await c('Input.insertText',{text})};
 await choose(owner);
 await type('**Capture regression**');
 await choose(other);
 assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'');
 await type('Other owner draft');
 await choose(owner);
 assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'**Capture regression**');
 await click('#workspace-note-close');
 await c('Page.reload');
 for(let i=0;i<80;i++){if(await ev('document.querySelectorAll("[data-workspace-record]").length===24'))break;await sleep(75)}
 await click('#workspace-capture');
 await choose(owner);
 assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'**Capture regression**');
 const screenshotDir=process.env.HR_SCREENSHOT_DIR;
 if(screenshotDir){
   const r=await c('Page.captureScreenshot',{format:'png'});
   await writeFile(join(screenshotDir,'connected-capture-draft.png'),Buffer.from(r.data,'base64'));
 }
 await click('#workspace-note-save');
 for(let i=0;i<80;i++){if(await ev('document.querySelectorAll("[data-workspace-record]").length===25'))break;await sleep(75)}
 assert.equal(await ev('document.querySelectorAll("[data-workspace-record]").length'),25);
 assert.match(await ev('document.querySelector("#workspace-inspector").textContent'),/Capture regression/);
 assert.equal(await ev('document.querySelector("#workspace-inspector strong").textContent'),'Capture regression');
 await click('#workspace-inspector button:nth-of-type(2)');
 await ev('(()=>{const e=document.querySelector("#workspace-note-text");e.value="Edited regression";e.dispatchEvent(new Event("input"));})()');
 await click('#workspace-note-close');
 await click('#workspace-inspector button:nth-of-type(2)');
 assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'Edited regression');
 await click('#workspace-note-save');
 for(let i=0;i<80;i++){if(await ev('document.querySelector("#workspace-inspector").textContent.includes("Edited regression")'))break;await sleep(75)}
 assert.match(await ev('document.querySelector("#workspace-inspector").textContent'),/Edited regression/);
 await click('#workspace-capture');await choose(other);
 assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'Other owner draft');
 await choose(owner);assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'');
 await click('#workspace-note-close');
 const response=await fetch('http://127.0.0.1:'+app.port+'/api/notepad?scope='+encodeURIComponent(owner),{headers:{"x-human-review-token":app.token}});
 const saved=(await response.json()).notes.filter(note=>note.text==='Edited regression');
 assert.equal(saved.length,1);
 const wait=async expression=>{for(let i=0;i<80;i++){if(await ev(expression))return;await sleep(75)}throw Error("Timed out: "+expression)};
 const button=async label=>{const selector=await ev('(()=>{document.querySelectorAll("[data-test-click]").forEach(e=>delete e.dataset.testClick);const b=[...document.querySelectorAll("#workspace-inspector button")].find(b=>b.textContent.trim()==='+JSON.stringify(label)+');if(!b)throw Error("No button");b.dataset.testClick="yes";return "[data-test-click=yes]"})()');await click(selector)};
 const field=async(id,value)=>ev('(()=>{const e=document.getElementById('+JSON.stringify(id)+');e.value='+JSON.stringify(value)+';e.dispatchEvent(new Event("input"));})()');
 await button("Done");
 await wait('document.querySelector("#workspace-inspector").textContent.includes("Reopen")');
 await button("Reopen");
 await wait('[...document.querySelectorAll("#workspace-inspector button")].some(b=>b.textContent==="Done")');
 await button("Delete note");
 await click('#workspace-delete-cancel');
 assert.equal(await ev('document.querySelector("#workspace-delete-dialog").open'),false);
 await button("Report issue");
 await field('workspace-report-destination',other);
 await field('workspace-report-expected','Expected');
 await field('workspace-report-actual','Observed');
 await field('workspace-report-steps','Reproduction');
 await click('#workspace-report-save');
 await wait('document.querySelector("#workspace-inspector").textContent.includes("View linked report")');
 await button("View linked report");
 await wait('document.querySelector("#workspace-inspector").textContent.includes("View source note")');
 await button("Move to Notes");
 await wait('document.querySelector("#workspace-inspector").textContent.includes("Mark fix available")&&!document.querySelector("#workspace-inspector").textContent.includes("Move to Notes")');
 await button("Mark fix available");
 await wait('document.querySelector("#workspace-inspector").textContent.includes("Reopen")');
 await button("View source note");
 await wait('[...document.querySelectorAll("#workspace-inspector button")].some(b=>b.textContent==="Done")');
 await field('workspace-query','Edited regression');
 await field('workspace-group','none');
 await field('workspace-sort','title');
 await field('workspace-view-name','Verification saved view');
 await click('#workspace-save-view button[type=submit]');
 await wait('document.querySelector("#workspace-read-status").textContent.includes("Saved view:")');
 const oldPort=app.port;
 app.dispose();app.server.close();
 app=await start(0);
 assert.notEqual(app.port,oldPort);
 await c('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/notepad/'+app.viewToken+'?scope='+encodeURIComponent(owner)+'&route=workspace'});
 await wait('document.querySelectorAll("[data-workspace-record]").length===26');
 await field('workspace-saved-views','Verification saved view');
 await click('#workspace-restore-view');
 assert.equal(await ev('document.querySelector("#workspace-query").value'),'Edited regression');
 assert.equal(await ev('document.querySelector("#workspace-group").value'),'none');
 assert.equal(await ev('document.querySelector("#workspace-sort").value'),'title');
 assert.equal(await ev('document.querySelectorAll("[data-workspace-record]").length'),1);
 await click('#workspace-capture');await choose(other);
 assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'Other owner draft');
 await click('#workspace-note-close');
 if(screenshotDir){const r=await c('Page.captureScreenshot',{format:'png'});await writeFile(join(screenshotDir,'connected-saved-view-restart.png'),Buffer.from(r.data,'base64'));}
 // Confirm whole notebook even when filtered to a single source record.
 await click('#workspace-move-all');
 assert.match(await ev('document.querySelector("#workspace-batch-summary").textContent'),/5 records.*4 hidden/);
 await click('#workspace-batch-cancel');
 assert.deepEqual(errors,[]);
 console.log("Status, delete cancel, report creation/promotion/backlinks, saved view and draft across new server origin, whole-move confirmation PASS");
 console.log('Capture, owner isolation, reload, sanitized rendering, edit, and native storage PASS');
}finally{ws?.close();chrome.kill();app.dispose();app.server.close();await rm(temp,{recursive:true,force:true}).catch(()=>{})}
