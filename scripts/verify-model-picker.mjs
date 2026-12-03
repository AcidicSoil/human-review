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

 await c('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/notepad/'+app.viewToken+'?scope='+encodeURIComponent('/projects/demo')+'&route=settings'});
 for(let i=0;i<100;i++){if(await ev('Boolean(document.getElementById("admission-policy-version")?.textContent)'))break;await sleep(75)}
 await click('[data-settings-view=notepad]');
 await ev('(()=>{const f=document.getElementById("reviewer-settings");f.elements.reviewerEnabled.checked=true;f.elements.provider.value="lmstudio";f.elements.provider.dispatchEvent(new Event("change"));f.dispatchEvent(new Event("input",{bubbles:true}));})()');
 for(let i=0;i<100;i++){if(await ev('Boolean(document.querySelector("#reviewer-profiles option[value=\'qwen3.5-4b-mtp\']"))'))break;await sleep(100)}
 assert(await ev('Boolean(document.querySelector("#reviewer-profiles option[value=\'qwen3.5-4b-mtp\']"))'));
 assert.equal(await ev('document.getElementById("reviewer-settings").elements.baseUrl.value'),'ws://127.0.0.1:1234');
 assert.equal(await ev('document.querySelector("#reviewer-model-ui [role=combobox]").getBoundingClientRect().height > 0'),true);
 await click('#reviewer-model-ui [role=combobox]');
 for(let i=0;i<50;i++){if(await ev('Boolean(document.querySelector("[data-slot=combobox-content]"))'))break;await sleep(50)}
 assert(await ev('Boolean(document.querySelector("[data-slot=combobox-content]"))'));
 await c('Input.insertText',{text:'qwen3.5-4b'});
 for(let i=0;i<50;i++){if(await ev('Array.from(document.querySelectorAll("[role=option]")).some(e=>e.textContent.includes("qwen3.5-4b-mtp"))'))break;await sleep(50)}
 const styles=await ev('(()=>{const p=document.querySelector("[data-slot=combobox-content]");const s=getComputedStyle(p);return {background:s.backgroundColor,width:p.getBoundingClientRect().width,overflow:s.overflow}})()');
 assert.notEqual(styles.background,'rgba(0, 0, 0, 0)');assert(styles.width>150);
 const opts=await ev('Array.from(document.querySelectorAll("[role=option]"),e=>e.textContent)');
 assert(opts.includes("qwen3.5-4b-mtp"));assert(opts.every(item=>item.includes("qwen3.5-4b")));
 for(let i=0;i<opts.indexOf("qwen3.5-4b-mtp")+1;i++){
 await c('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
 await c('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowDown',code:'ArrowDown',windowsVirtualKeyCode:40});
 }
 await c('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
 await sleep(100);
 assert.equal(await ev('document.getElementById("reviewer-settings").elements.model.value'),'qwen3.5-4b-mtp');
 await click('#reviewer-settings button[type=submit]');
 for(let i=0;i<100;i++){if(await ev('document.getElementById("reviewer-settings-status").textContent==="Reviewer saved."'))break;await sleep(50)}
 assert.equal(await ev('document.getElementById("reviewer-settings-status").textContent'),'Reviewer saved.');
 await ev('(()=>{const f=document.getElementById("reviewer-settings");f.elements.provider.value="compatible";f.elements.provider.dispatchEvent(new Event("change"));})()');
 await click('#reviewer-model-ui [role=combobox]');
 await c('Input.insertText',{text:'custom-model-id'});
 await click('#reviewer-settings button[type=submit]');
 for(let i=0;i<100;i++){if(await ev('document.getElementById("reviewer-settings").elements.model.value==="custom-model-id" && document.getElementById("reviewer-settings-status").textContent==="Reviewer saved."'))break;await sleep(50)}
 assert.equal(await ev('document.getElementById("reviewer-settings").elements.model.value'),'custom-model-id');
 const saved=await(await fetch('http://127.0.0.1:'+app.port+'/api/notepad/admission',{headers:{'x-human-review-token':app.token}})).json();
 assert.equal(saved.settings.reviewer.model,'custom-model-id');
 assert.equal(saved.settings.reviewer.provider,'compatible');
 assert.equal(await ev('document.querySelector("#reviewer-model-ui [role=combobox]").value'),'custom-model-id');
 for(let i=0;i<100;i++){if(await ev('document.querySelector("#reviewer-model-ui [role=combobox]").getAttribute("aria-expanded")==="false" && !document.querySelector("#reviewer-settings button[type=submit]").disabled'))break;await sleep(50)}
 await click('#settings-notepad [data-hr-field=reviewerEnabled] [role=switch]');
 for(let i=0;i<100;i++){if(await ev('document.querySelector("#reviewer-model-ui [role=combobox]").disabled'))break;await sleep(50)}
 assert.equal(await ev('document.querySelector("#reviewer-model-ui [role=combobox]").disabled'),true);
 assert.equal(errors.filter(error=>error.exceptionDetails).length,0);
 console.log('1920x1080 UIAble model search, keyboard selection, custom ID persistence PASS');
}finally{ws?.close();chrome.kill();app.dispose();app.server.close();await rm(temp,{recursive:true,force:true}).catch(()=>{})}
