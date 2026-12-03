import {spawn} from 'node:child_process';
import http from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url)).replace(/\/$/,'');
const temp=await mkdtemp(join(tmpdir(),'hr-workspace-browser-'));
process.env.HUMAN_REVIEW_STATE_DIR=join(temp,'state');
const {start}=await import(root+'/src/server.js');

let testModelLoaded=false;
const provider=http.createServer(async(req,res)=>{
 res.setHeader('content-type','application/json');
 if(req.url==='/api/tags')return res.end(JSON.stringify({models:[{name:'test-model:latest'}]}));
 if(req.url==='/api/ps')return res.end(JSON.stringify({models:testModelLoaded?[{name:'test-model:latest'}]:[]}));
 let raw='';for await(const chunk of req)raw+=chunk;
 const body=JSON.parse(raw);
 if(req.url==='/api/generate'){assert.equal(body.keep_alive,0);testModelLoaded=false;return res.end(JSON.stringify({done:true,done_reason:'unload'}));}
 assert.equal(req.url,'/api/chat');testModelLoaded=true;
 res.end(JSON.stringify({model:'test-model:latest',message:{role:'assistant',content:JSON.stringify({verdict:'uncertain',confidence:0,summary:'Synthetic check',checks:{intent:'unknown',unfinished:'unknown',actionable:'unknown',unique:'unknown'}})},done:true,done_reason:'stop',prompt_eval_count:1,eval_count:1}));
});
await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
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
 const click=async sel=>{for(let i=0;i<100;i++){if(await ev('Boolean(document.querySelector('+JSON.stringify(sel)+'))'))break;await sleep(50)}const [x,y]=await ev('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()');await c('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await c('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})};
 await c('Page.enable');await c('Runtime.enable');await c('Log.enable');await c('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});

 await c('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/notepad/'+app.viewToken+'?scope='+encodeURIComponent('/projects/demo')+'&route=settings'});
 for(let i=0;i<100;i++){if(await ev('Boolean(document.getElementById("admission-policy-version")?.textContent)'))break;await sleep(75)}
 await click('[data-settings-view=appearance]');
 for(let i=0;i<100;i++){if(await ev('Boolean(document.querySelector("#settings-appearance [data-slot=select-trigger]"))'))break;await sleep(50)}
 assert(await ev('Boolean(document.querySelector("#settings-appearance [data-slot=select-trigger]"))'));
 await click('#settings-appearance [data-slot=select-trigger]');
 await click('[role=option][data-value=dark]');
 assert.equal(await ev('document.documentElement.dataset.theme'),'dark');
 await click('[data-settings-view=notepad]');
 const toggle='#settings-notepad [data-hr-field=showDate] [role=switch]';
 assert.equal(await ev('document.querySelector('+JSON.stringify(toggle)+').getAttribute("aria-checked")'),'true');
 const measureSwitches = async () => {
   await sleep(250);
   const geometry = await ev(`Array.from(document.querySelectorAll('[role="switch"]')).filter(root => root.getBoundingClientRect().width > 0).map(root => {
     const track=root.getBoundingClientRect(), thumb=root.querySelector('[data-slot="switch-thumb"]').getBoundingClientRect();
     const css=getComputedStyle(root);
     return {id:root.id,checked:root.getAttribute('aria-checked')==='true',width:track.width,height:track.height,thumbWidth:thumb.width,thumbHeight:thumb.height,left:thumb.left-track.left,right:track.right-thumb.right,top:thumb.top-track.top,bottom:track.bottom-thumb.bottom,padding:css.padding,align:css.justifyContent};
   })`);
   assert(geometry.length>0);
   for(const item of geometry){
     assert.equal(item.width,32, 'Track width: '+item.id);
     assert.equal(item.height,18, 'Track height: '+item.id);
     assert.equal(item.thumbWidth,14, 'Thumb diameter: '+item.id);
     assert.equal(item.thumbHeight,14, 'Thumb diameter: '+item.id);
     assert(item.left>=1 && item.right>=1, 'Thumb must stay inside track: '+item.id);
     assert(Math.abs(item.top-item.bottom)<=1, 'Thumb must be vertically centered: '+item.id);
     assert(Math.abs((item.checked?item.right:item.left)-item.top)<=1, 'Thumb must have equal outer inset: '+item.id);
     assert(Math.abs(item.thumbWidth-item.thumbHeight)<=1, 'Thumb must remain circular: '+item.id);
   }
 };
 await measureSwitches();
 await ev('document.querySelector('+JSON.stringify(toggle)+').focus()');
 await c('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32});
 await c('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
 assert.equal(await ev('document.querySelector("[data-pref=showDate]").checked'),false);
 assert.equal(await ev('document.querySelector('+JSON.stringify(toggle)+').getAttribute("aria-checked")'),'false');
 await measureSwitches();
 await click('#settings-notepad [data-hr-field=provider] [data-slot=select-trigger]');
 await click('[role=option][data-value=ollama]');
 await ev('(()=>{const f=document.getElementById("reviewer-settings");f.elements.baseUrl.value='+JSON.stringify('http://127.0.0.1:'+provider.address().port)+';f.elements.baseUrl.dispatchEvent(new Event("change",{bubbles:true}));})()');
 await click('#reviewer-model-ui [role=combobox]');
 await c('Input.insertText',{text:'test-model'});
 await click('#reviewer-test');
 for(let i=0;i<100;i++){if(await ev('document.getElementById("reviewer-settings-status").textContent.includes("Model cleanup: unloaded")'))break;await sleep(50)}
 assert.match(await ev('document.getElementById("reviewer-settings-status").textContent'),/Model cleanup: unloaded/);
 assert.equal(testModelLoaded,false);
 const unloadSwitch='#settings-notepad [data-hr-field=unloadAfterTest] [role=switch]';
 assert.equal(await ev('document.querySelector('+JSON.stringify(unloadSwitch)+').getAttribute("aria-checked")'),'true');
 for(let i=0;i<100;i++){if(await ev('document.querySelector("#reviewer-model-input").getAttribute("aria-expanded")==="false"'))break;await sleep(50)}
 await click(unloadSwitch);
 assert.equal(await ev('document.querySelector('+JSON.stringify(unloadSwitch)+').getAttribute("aria-checked")'),'false');
 await click('#reviewer-settings [type=submit]');
 for(let i=0;i<100;i++){if(await ev('document.getElementById("reviewer-settings-status").textContent==="Reviewer saved."'))break;await sleep(50)}
 const retainedSettings=await(await fetch('http://127.0.0.1:'+app.port+'/api/notepad/admission',{headers:{'x-human-review-token':app.token}})).json();
 assert.equal(retainedSettings.settings.unloadAfterTest,false);
 await click('#reviewer-test');
 for(let i=0;i<100;i++){if(await ev('document.getElementById("reviewer-settings-status").textContent.includes("Model cleanup: disabled")'))break;await sleep(50)}
 assert.match(await ev('document.getElementById("reviewer-settings-status").textContent'),/Model cleanup: disabled/);
 assert.equal(testModelLoaded,true);
 await click(unloadSwitch);
 for(let i=0;i<100;i++){if(await ev('document.querySelector("#reviewer-model-input").getAttribute("aria-expanded")==="false"'))break;await sleep(50)}
 await click('#settings-notepad [data-hr-field=provider] [data-slot=select-trigger]');
 await sleep(150);
 await click('[role=option][data-value=compatible]');
 assert.equal(await ev('document.querySelector("#reviewer-settings [name=provider]").value'),'compatible');
 assert.equal(await ev('document.querySelector("#reviewer-settings [name=baseUrl]").value'),'http://127.0.0.1:1234/v1');
 assert.equal(await ev('document.getElementById("reviewer-reasoning").hidden'),true);
 await click('#reviewer-model-ui [role=combobox]');
 await c('Input.insertText',{text:'custom-model'});
 await click('#reviewer-settings [type=submit]');
 for(let i=0;i<100;i++){if(await ev('document.getElementById("reviewer-settings-status").textContent==="Reviewer saved."'))break;await sleep(50)}
 const saved=await(await fetch('http://127.0.0.1:'+app.port+'/api/notepad/admission',{headers:{'x-human-review-token':app.token}})).json();
 assert.equal(saved.settings.reviewer.model,'custom-model');
 assert.equal(saved.settings.reviewer.provider,'compatible');
 for(let i=0;i<100;i++){if(await ev('document.querySelector("#reviewer-model-input").getAttribute("aria-expanded")==="false" && !document.querySelector("#reviewer-settings button[type=submit]").disabled'))break;await sleep(50)}
 await click('#settings-notepad [data-hr-field=reviewerEnabled] [role=switch]');
 for(let i=0;i<100;i++){if(await ev('document.querySelector("#reviewer-model-input").disabled'))break;await sleep(50)}
 assert.equal(await ev('document.querySelector("#reviewer-model-input").disabled'),true);
 await click('#reviewer-settings [type=submit]');
 for(let i=0;i<100;i++){if((await(await fetch('http://127.0.0.1:'+app.port+'/api/notepad/admission',{headers:{'x-human-review-token':app.token}})).json()).settings.reviewerEnabled===false)break;await sleep(50)}
 const disabled=await(await fetch('http://127.0.0.1:'+app.port+'/api/notepad/admission',{headers:{'x-human-review-token':app.token}})).json();
 assert.equal(disabled.settings.reviewerEnabled,false);
 await click('[data-settings-view=admission]');
 for(let i=0;i<100;i++){if(await ev('document.querySelector("#settings-admission [data-hr-field=automatic] [role=switch]").disabled'))break;await sleep(50)}
 assert.equal(await ev('document.querySelector("#settings-admission [data-hr-field=automatic] [role=switch]").disabled'),true);
 await measureSwitches();
 await click('[data-settings-view=appearance]');
 await click('#settings-appearance [data-slot=select-trigger]');
 await sleep(150);
 await click('[role=option][data-value=light]');
 for(let i=0;i<100;i++){if(await ev('document.documentElement.dataset.theme==="light"'))break;await sleep(50)}
 assert.equal(await ev('document.documentElement.dataset.theme'),'light');
 await click('[data-settings-view=notepad]');
 await measureSwitches();
 console.log('Switch geometry: 32×18 track, 14×14 thumb, symmetric 2px inset in both themes and both states PASS');
 assert.equal(errors.filter(error=>error.exceptionDetails).length,0);
 console.log('1920x1080 UIAble settings: theme, preferences, provider, custom model, connection cleanup, disable and persistence PASS');
}finally{ws?.close();chrome.kill();provider.closeAllConnections();provider.close();app.dispose();app.server.close();await rm(temp,{recursive:true,force:true}).catch(()=>{})}
