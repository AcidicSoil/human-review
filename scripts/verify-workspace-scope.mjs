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
const longOwner='/projects/'+('nested-directory/'.repeat(12))+'deep-notebook';
const owners=['/projects/human-review','/projects/pinchtab-profile-manager','/projects/abpt',other,'/work/human-review','/projects/stackforge',longOwner,...Array.from({length:13},(_,i)=>'/projects/fixture-'+String(i).padStart(2,'0'))];
for(const owner of owners){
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
 for(let i=0;i<80;i++){if(await ev('document.querySelectorAll("[data-workspace-record]").length===80'))break;await sleep(75)}
 assert.equal(await ev('document.querySelectorAll("[data-workspace-record]").length'),80);
 const dimensions=await ev('(()=>{const box=s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.width,r.height]};return {viewport:[innerWidth,innerHeight],document:[document.documentElement.scrollWidth,document.documentElement.scrollHeight],sidebar:box(".workspace-sidebar"),list:box(".workspace-aggregate-list"),inspector:box(".workspace-inspector")}})()');
 assert.deepEqual(dimensions.viewport,dimensions.document);
 console.log(JSON.stringify(dimensions));



 const evidence=process.env.HR_SCREENSHOT_DIR || join(temp,'evidence');
 await mkdir(evidence,{recursive:true});
 const shot=async name=>{const r=await c('Page.captureScreenshot',{format:'png'});await writeFile(join(evidence,name+'.png'),Buffer.from(r.data,'base64'))};
 const count=()=>ev('document.querySelectorAll("[data-workspace-record]").length');
 const active=()=>ev('document.activeElement.id');
 const shown=()=>ev('!document.querySelector("#workspace-scope-panel").hidden');
 const key=async(k,vk,mod=0)=>{const p={key:k,code:k===' '?'Space':k,modifiers:mod,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,...(k==='Enter'?{text:'\r',unmodifiedText:'\r'}:k===' '?{text:' ',unmodifiedText:' '}: {})};await c('Input.dispatchKeyEvent',{type:'keyDown',...p});await c('Input.dispatchKeyEvent',{type:'keyUp',...p})};
 const wait=async(expr)=>{for(let i=0;i<100;i++){if(await ev(expr))return;await sleep(40)}throw Error('Timed out: '+expr)};
 const sel=(type,owner)=>type==='only'?'[data-only='+JSON.stringify(owner)+']':'#workspace-scopes input[value='+JSON.stringify(owner)+']';
 const open=async()=>{await click('#workspace-scope-summary');assert(await shown());assert.equal(await active(),'workspace-scope-search')};
 const close=async()=>{for(let i=0;i<2&&await shown();i++)await key('Escape',27)};
 const reset=async()=>{await close();await open();await click('#workspace-all-scopes');assert.equal(await count(),80)};
 const commit=async()=>click('#workspace-scope-apply');
 const state=()=>ev(`(()=>({rows:document.querySelectorAll('[data-workspace-record]').length,inspected:document.querySelector('[data-workspace-record][aria-pressed=true]')?.dataset.workspaceRecord,ledger:document.querySelector('#workspace-selection-summary').textContent,owner:document.querySelector('#project-notebooks').value,filter:['query','kind','status','group','sort'].map(k=>document.querySelector('#workspace-'+k).value)}))()`);
 const results=[];
 {
   const v=2;
   await close();
   await c('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/notepad/'+app.viewToken+'?scope='+encodeURIComponent('/projects/human-review')+'&route=workspace'});
   await wait('document.querySelectorAll("[data-workspace-record]").length===80');
   const r={v,checks:[],timings:[],observations:{}};
   const run=async(name,fn)=>{try{await fn();r.checks.push({name,status:'PASS'});console.log('PASS',v,name)}catch(e){r.checks.push({name,status:'FAIL',detail:e.message});console.log('FAIL',v,name,e.message)}finally{await close()}};
   await run('T0 warmup and geometry',async()=>{
     assert.equal(await count(),80);await shot('scope-closed');const nav=await ev('document.querySelector(".workspace-nav").getBoundingClientRect().top');await open();await sleep(180);await shot('scope-open');
     const g=await ev(`(()=>{const p=document.querySelector('#workspace-scope-panel'),r=p.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height,nav:document.querySelector('.workspace-nav').getBoundingClientRect().top,rows:p.querySelectorAll('[data-owner]').length,scroll:p.querySelector('#workspace-scopes').scrollHeight,client:p.querySelector('#workspace-scopes').clientHeight,doc:[document.documentElement.scrollWidth,document.documentElement.scrollHeight]}})()`);r.observations.geometry=g;
     assert.equal(g.rows,20);assert(g.x>=0&&g.y>=0&&g.right<=1920&&g.bottom<=1080);assert(Math.abs(g.nav-nav)<1);assert.deepEqual(g.doc,[1920,1080]);
   });
   await run('T1 exact duplicate path direct single',async()=>{
     await open();await c('Input.insertText',{text:'/work/human-review'});assert.equal(await ev('document.querySelectorAll("#workspace-scopes [data-owner]").length'),1);assert.equal(await count(),80);await click(sel('only','/work/human-review'));assert.equal(await count(),4);assert.equal(await active(),'workspace-scope-summary');assert(await ev('[...document.querySelectorAll("[data-workspace-record]")].every(e=>JSON.parse(e.dataset.workspaceRecord)[0]==="/work/human-review")'));r.observations.singleActions=2;
   });
   await run('T2 exact multi, all, zero',async()=>{
     await open();await click(sel('check','/projects/human-review'));const intermediate=await count();assert.equal(intermediate,4);await commit();assert.equal(await count(),8);r.observations.multiActions=3;r.observations.intermediateMultiRows=intermediate;
     await open();await click('#workspace-scope-clear');await commit();assert.equal(await count(),0);await shot('scope-zero');await reset();r.observations.allActions=2;
   });
   await run('T3 long path and recover no match',async()=>{
     await open();await c('Input.insertText',{text:'deep-notebook'});assert.equal(await ev('document.querySelectorAll("#workspace-scopes [data-owner]").length'),1);assert.equal(await ev('document.querySelector("#workspace-scopes [data-owner]").dataset.owner'),longOwner);assert.equal(await count(),80);assert.match(await ev('document.querySelector("#workspace-scope-count").textContent'),/hidden/);await shot('scope-long-path');await click('#workspace-scope-clear-search');await c('Input.insertText',{text:'no-match-xyz'});assert.match(await ev('document.querySelector("#workspace-scopes").textContent'),/No matching/);assert.equal(await count(),80);await shot('scope-no-match');await click('#workspace-scope-clear-search');assert.equal(await active(),'workspace-scope-search');assert.equal(await ev('document.querySelectorAll("#workspace-scopes [data-owner]").length'),20);
   });
   await run('T4 hidden record selection and filters survive',async()=>{
     await reset();await click('#workspace-query');await c('Input.insertText',{text:'Review'});await click('#workspace-sort');await key('End',35);await key('Enter',13);await click('#workspace-group');await key('End',35);await key('Enter',13);
     const owner='/projects/abpt';const k=await ev('[...document.querySelectorAll("[data-workspace-select]")].find(e=>JSON.parse(e.dataset.workspaceSelect)[0]==="/projects/abpt").dataset.workspaceSelect');
     await click('[data-workspace-select='+JSON.stringify(k)+']');await click('[data-workspace-record='+JSON.stringify(k)+']');const before=await state();assert.equal(before.inspected,k);assert.match(before.ledger,/1 selected/);
     await open();await c('Input.insertText',{text:'/work/human-review'});await click(sel('only','/work/human-review'));const hidden=await state();assert.match(hidden.ledger,/1 hidden/);assert.deepEqual(hidden.filter,before.filter);assert.equal(hidden.owner,before.owner);await reset();const after=await state();assert.match(after.ledger,/1 selected/);assert.equal(await ev('document.querySelector('+JSON.stringify('[data-workspace-select='+JSON.stringify(k)+']')+').checked'),true);assert.deepEqual(after.filter,before.filter);assert.equal(after.owner,before.owner);r.observations.context={before,hidden,after,originalInspectionRestored:after.inspected===k};assert.equal(after.inspected,k,'committed scope round trip restores inspection');
   });
   await run('T5 revise membership and inspect continuity',async()=>{
     await reset();const k=await ev('[...document.querySelectorAll("[data-workspace-record]")].find(e=>JSON.parse(e.dataset.workspaceRecord)[0]==="/projects/abpt").dataset.workspaceRecord');await click('[data-workspace-record='+JSON.stringify(k)+']');const before=await state();await open();await click(sel('check','/projects/abpt'));const removed=await state();await click(sel('check','/projects/abpt'));const restored=await state();await commit();const final=await state();assert.equal(final.rows,80);assert.equal(final.owner,before.owner);assert.equal(removed.inspected,before.inspected);assert.equal(removed.rows,80);assert.deepEqual(final.filter,before.filter);r.observations.revision={initial:before.inspected,intermediate:removed.inspected,restored:restored.inspected,final:final.inspected,intermediateRows:removed.rows,inspectionPreserved:final.inspected===before.inspected};await open();await click(sel('check','/projects/abpt'));await shot('scope-revision');await close();const dismissed=await count();r.observations.dismissedRows=dismissed;assert.equal(dismissed,80);await reset();
   });
   await run('T6 keyboard, names, focus and contrast samples',async()=>{
     await ev('document.querySelector("#workspace-scope-summary").focus()');await key('Enter',13);assert(await shown());assert.equal(await active(),'workspace-scope-search');
     await key('Tab',9);assert.equal(await active(),'workspace-scope-clear-search');await key('Tab',9,8);assert.equal(await active(),'workspace-scope-search');
     const style=await ev(`(()=>{const p=document.querySelector('#workspace-scope-panel'),f=document.activeElement,styles=e=>{const s=getComputedStyle(e);return {color:s.color,background:s.backgroundColor,outline:s.outlineColor,outlineStyle:s.outlineStyle,outlineWidth:s.outlineWidth}};return {panel:styles(p),focus:styles(f),label:styles(p.querySelector('label')),button:styles(p.querySelector('#workspace-all-scopes')),row:styles(p.querySelector('[data-owner]')),small:styles(p.querySelector('[data-owner] small')),targets:[...p.querySelectorAll('button,input[type=search],label.workspace-scope-check')].filter(e=>e.getClientRects().length).map(e=>({id:e.id||e.htmlFor,w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}))}})()`);r.observations.styles=style;
     const ax=await c('Accessibility.getFullAXTree');r.observations.ax=ax.nodes.filter(n=>!n.ignored&&(/Search projects|Project scope|View only |Only |Include |Choose multiple|Apply [0-9]+|Clear search|All projects/.test(n.name?.value||''))).map(n=>({role:n.role?.value,name:n.name?.value,properties:n.properties?.filter(p=>['checked','expanded','pressed','focused'].includes(p.name))}));assert(r.observations.ax.some(n=>n.name==='Search projects'));assert(r.observations.ax.some(n=>n.name==='All projects'));
     await shot('scope-keyboard-focus');
     await key('ArrowDown',40);const first=await active();assert.match(first,/^workspace-scope-/);const checkbox=await active();assert.match(checkbox,/^workspace-scope-check-/);const old=await ev('document.activeElement.checked');await key(' ',32);assert.equal(await active(),checkbox);assert.equal(await ev('document.activeElement.checked'),!old);assert.equal(await ev('document.querySelectorAll(".proto-picker").length'),0);await shot('scope-keyboard-toggle');await key('Escape',27);assert.equal(await shown(),false);assert.equal(await active(),'workspace-scope-summary');await reset();
   });
   await run('T7 repeated single/all actions and latency',async()=>{
     await reset();
     await ev(`(()=>{window.__e5={events:[],eventTiming:[]};document.addEventListener('click',e=>{if(!e.target.closest('#workspace-scope-summary,#workspace-scope-panel'))return;const t=performance.now();requestAnimationFrame(()=>requestAnimationFrame(()=>window.__e5.events.push(performance.now()-t)))},true);if(PerformanceObserver.supportedEntryTypes.includes('event'))new PerformanceObserver(l=>window.__e5.eventTiming.push(...l.getEntries().filter(e=>e.interactionId).map(e=>({name:e.name,duration:e.duration})))).observe({type:'event',durationThreshold:16});})()`);
     for(let n=0;n<5;n++){const t=performance.now();await open();await click(sel('only','/projects/abpt'));assert.equal(await count(),4);await open();await click('#workspace-all-scopes');assert.equal(await count(),80);r.timings.push(performance.now()-t);await sleep(45)}
     await sleep(120);const metrics=await ev('window.__e5');r.observations.latency=metrics;assert(metrics.events.length>=15);assert(metrics.events.every(x=>x<400));r.observations.repeatedActions=20;
   });
   await run('T8 outside action and native dialog focus',async()=>{
     await open();await click('#workspace-capture');assert.equal(await shown(),false);assert(await ev('document.querySelector("#workspace-note-dialog").open'));assert(await ev('document.querySelector("#workspace-note-dialog").contains(document.activeElement)'));await key('Escape',27);assert.equal(await ev('document.querySelector("#workspace-note-dialog").open'),false);assert.equal(await active(),'workspace-capture');
   });
   await run('T10 owner capture draft and explicit inspector override',async()=>{
      await reset();await click('#workspace-capture');
      await ev('document.querySelector("#workspace-note-owner").focus()');
      const opts=await ev('[...document.querySelector("#workspace-note-owner").options].map(o=>o.value)');
      const idx=opts.indexOf('/projects/abpt');assert(idx>0);
      await key('Home',36);for(let n=0;n<idx;n++)await key('ArrowDown',40);await key('Enter',13);
      assert.equal(await ev('document.querySelector("#workspace-note-owner").value'),'/projects/abpt');
      await click('#workspace-note-text');await key('a',65,2);await c('Input.insertText',{text:'E6 synthetic owner draft'});await click('#workspace-note-close');
      await open();await c('Input.insertText',{text:'/work/human-review'});await click(sel('only','/work/human-review'));await reset();
      await click('#workspace-capture');await ev('document.querySelector("#workspace-note-owner").focus()');await key('Home',36);for(let n=0;n<idx;n++)await key('ArrowDown',40);await key('Enter',13);
      assert.equal(await ev('document.querySelector("#workspace-note-text").value'),'E6 synthetic owner draft');await click('#workspace-note-close');
      const a=await ev('[...document.querySelectorAll("[data-workspace-record]")].find(e=>JSON.parse(e.dataset.workspaceRecord)[0]==="/projects/abpt").dataset.workspaceRecord');await click('[data-workspace-record='+JSON.stringify(a)+']');
      await open();await c('Input.insertText',{text:'/work/human-review'});await click(sel('only','/work/human-review'));
      const b=await ev('[...document.querySelectorAll("[data-workspace-record]")].at(-1).dataset.workspaceRecord');await click('[data-workspace-record='+JSON.stringify(b)+']');await reset();assert.equal((await state()).inspected,b,'explicit selection overrides prior intent');
      await open();await click('#workspace-scope-clear');await commit();assert.equal(await count(),0);await reset();assert.equal((await state()).inspected,b,'zero round trip restores intent');
      await shot('scope-restored');
   });
   await run('T11 reduced motion and route filter restoration',async()=>{
     await reset();await c('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
     await open();assert.equal(await ev('document.querySelector("#workspace-scope-panel").getAnimations().length'),0);await close();
     await c('Emulation.setEmulatedMedia',{features:[]});
     await click('#workspace-kind');await key('Home',36);await key('Enter',13);
     const prior=await ev('document.querySelector("#workspace-kind").value');
     await click('[data-route=handoffs]');await wait('document.querySelector("#workspace-kind").value==="handoffs"');
     await click('[data-route=workspace]');await wait('document.querySelector("#workspace-kind").value==='+JSON.stringify(prior));
     await wait('document.querySelector("#workspace-read-status").textContent==="Workspace loaded"');
     assert.equal(await count(),80);
   });
   await run('T9 failed refresh then retry retains scope',async()=>{
     await reset();await open();await click(sel('only','/projects/abpt'));assert.equal(await count(),4);
     await c('Network.enable');await c('Network.setBlockedURLs',{urls:['*api/notepad/workspace']});await click('#workspace-refresh');await wait('document.querySelector("#workspace-read-status").textContent.includes("Could not load workspace")');assert.equal(await count(),4);await open();assert.equal(await ev('document.querySelector("#workspace-all-scopes").disabled'),true);assert.match(await ev('document.querySelector("#workspace-scope-warning").textContent'),/retained/);await shot('scope-refresh-error');await c('Network.setBlockedURLs',{urls:[]});await click('#workspace-scope-retry');await wait('document.querySelector("#workspace-read-status").textContent==="Workspace loaded"');assert.equal(await count(),4);assert.equal(await ev('document.querySelector("#workspace-all-scopes").disabled'),false);await close();await reset();
   });
   await c('Network.setBlockedURLs',{urls:[]}).catch(()=>{});
   results.push(r);
   await writeFile(join(evidence,'results.json'),JSON.stringify({dimensions,results,errors},null,2));
 }
 console.log(JSON.stringify(results.map(r=>({v:r.v,checks:r.checks,geometry:r.observations.geometry,revision:r.observations.revision,contextRestored:r.observations.context?.originalInspectionRestored,actions:[r.observations.singleActions,r.observations.multiActions,r.observations.allActions],maxProxy:r.observations.latency?Math.max(...r.observations.latency.events):null,timings:r.timings,axCount:r.observations.ax?.length})),null,2));
 console.log('Console/runtime entries:',errors.length);assert.equal(errors.length,0);assert.equal(results.flatMap(r=>r.checks).filter(x=>x.status==='FAIL').length,0);
}finally{ws?.close();chrome.kill();app.dispose();app.server.close();await rm(temp,{recursive:true,force:true}).catch(()=>{})}
