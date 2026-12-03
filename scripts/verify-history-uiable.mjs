import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url)).replace(/\/$/,'');
const temp=await mkdtemp(join(tmpdir(),'hr-workspace-browser-'));
process.env.HUMAN_REVIEW_STATE_DIR=join(temp,'state');
const {start}=await import(root+'/src/server.js');

let app=await start(0,{reviewRunner:async()=>({verdict:"uncertain",confidence:0.6,summary:"Check intent",checks:{intent:"unknown",unfinished:"pass",actionable:"pass",unique:"pass"}})});
for(const text of ["First submission","Second submission"]){
 const res=await fetch('http://127.0.0.1:'+app.port+'/api/notepad?scope='+encodeURIComponent('/projects/demo'),{method:"POST",headers:{"x-human-review-token":app.token,"content-type":"application/json"},body:JSON.stringify({text})});
 assert.equal(res.status,202);
}
const chrome=spawn(process.env.CHROME_BIN || '/usr/bin/google-chrome',['--headless','--disable-gpu','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+join(temp,'chrome'),'--window-size=1920,1080','about:blank'],{stdio:'ignore'});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));let ws;
try{
 let port;for(let i=0;i<100;i++){try{port=(await readFile(join(temp,'chrome/DevToolsActivePort'),'utf8')).split('\n')[0];break}catch{await sleep(80)}}
 assert(port);
 const targets=await(await fetch('http://127.0.0.1:'+port+'/json/list')).json();
 ws=new WebSocket(targets.find(t=>t.type==='page').webSocketDebuggerUrl);
 await new Promise((resolve,reject)=>{ws.onopen=resolve;ws.onerror=reject});
 let seq=0;const pending=new Map(),errors=[];
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(m.error)p.reject(Error(m.error.message));else p.resolve(m.result)}else if(m.method==='Runtime.exceptionThrown'||m.method==='Log.entryAdded'&&m.params.entry.level==='error')errors.push(m.params)};
 const c=(method,params={})=>new Promise((resolve,reject)=>{const id=++seq;pending.set(id,{resolve,reject});ws.send(JSON.stringify({id,method,params}))});
 const ev=async expression=>{const r=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value};
 const click=async sel=>{const [x,y]=await ev('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await c('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await c('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})};
 await c('Page.enable');await c('Runtime.enable');await c('Log.enable');await c('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});

 await c('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/notepad/'+app.viewToken+'?scope='+encodeURIComponent('/projects/demo')+'&route=admission'});
 for(let i=0;i<100;i++){if(await ev('document.querySelectorAll(".admission-card").length===2'))break;await sleep(75)}
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),2);

 const faces = await ev('(()=>[...document.querySelectorAll(".admission-card")].map(card=>{const summary=card.querySelector("summary"),id=summary.querySelector(".admission-short-id"),header=summary.querySelector(".admission-card-header");return {id:id.title,x:id.getBoundingClientRect().left,headerX:header.getBoundingClientRect().left,open:card.open}}))()');
 assert(faces.every(face=>face.id.length===36&&face.x>face.headerX&&!face.open));
 await click('.admission-card > summary');
 await click('.admission-card .admission-actions button');
 for(let i=0;i<100&&await ev('document.querySelectorAll(".admission-card").length')!==1;i++)await sleep(50);
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),1);
 await ev('(()=>{const f=document.getElementById("admission-filter");f.value="history";f.dispatchEvent(new Event("change"));})()');
 await click('.admission-card > summary');
 await click('[data-history-action="regenerate"]');
 assert.match(await ev('document.getElementById("admission-history-warning").textContent'),/unchanged until/);
 await click('#admission-history-cancel');
 await click('[data-history-action="delete"]');
 assert(await ev('Boolean(document.querySelector("[data-slot=alert-dialog-content] [id=admission-history-form]"))'));
 assert.equal(await ev('document.querySelector("[data-slot=alert-dialog-content]").getAttribute("role")'),'alertdialog');
 assert.equal(await ev('window.hrDialogs.open(document.getElementById("admission-history-dialog"))'),true);
 assert.equal(await ev('document.querySelectorAll("[data-slot=alert-dialog-content]").length'),1);
 await c('Input.dispatchMouseEvent',{type:'mousePressed',x:12,y:12,button:'left',clickCount:1});
 await c('Input.dispatchMouseEvent',{type:'mouseReleased',x:12,y:12,button:'left',clickCount:1});
 assert.equal(await ev('document.getElementById("admission-history-dialog").open'),true);
 assert.equal(await ev('document.querySelector("[data-slot=alert-dialog-content]").getAttribute("aria-labelledby")'),'admission-history-title');
 for(let i=0;i<50;i++){if(await ev('document.activeElement.id==="admission-history-cancel"'))break;await sleep(50)}
 assert.equal(await ev('document.activeElement.id'),'admission-history-cancel');
 assert.match(await ev('document.getElementById("admission-history-warning").textContent'),/approved note/);
 const id=await ev('document.querySelector(".admission-short-id").title');
 const notes=async()=> (await (await fetch('http://127.0.0.1:'+app.port+'/api/notepad?scope='+encodeURIComponent('/projects/demo'),{headers:{"x-human-review-token":app.token}})).json()).notes;
 assert((await notes()).some(n=>n.id===id));
 await c('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 await c('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
 for(let i=0;i<50;i++){if(await ev('!document.getElementById("admission-history-dialog").open'))break;await sleep(50)}
 assert.equal(await ev('document.getElementById("admission-history-dialog").open'),false);
 assert((await notes()).some(n=>n.id===id));
 await click('[data-history-action="delete"]');
 await click('#admission-history-confirm');
 for(let i=0;i<100&&(await notes()).some(n=>n.id===id);i++)await sleep(50);
 assert(!(await notes()).some(n=>n.id===id));
 assert.deepEqual(errors,[]);
 console.log('1920x1080 UIAble AlertDialog: label, safe initial focus, Escape cancel, confirmed deletion PASS');
}finally{ws?.close();chrome.kill();app.dispose();app.server.close();await rm(temp,{recursive:true,force:true}).catch(()=>{})}
