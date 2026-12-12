import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url)).replace(/\/$/,'');
const temp=await mkdtemp(join(tmpdir(),'hr-workspace-browser-'));
process.env.HUMAN_REVIEW_STATE_DIR=join(temp,'state');
const {start}=await import(root+'/src/server.js');

let heldSubmission, releaseReview;
let app=await start(0,{reviewRunner:async(prompt,_schema,_signal,config)=>{
 if(heldSubmission===JSON.parse(prompt).submission) await new Promise(resolve=>{releaseReview=resolve;});
 if(JSON.parse(prompt).submission==="Incomplete review fixture" && config.provider==="system-one") throw new SyntaxError("Truncated JSON");
 return {verdict:"uncertain",confidence:0.6,summary:"Check intent",checks:{intent:"unknown",unfinished:"pass",actionable:"pass",unique:"pass"}};
}});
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
 const click=async sel=>{
   let point;
   for(let i=0;i<100;i++){
     point=await ev('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e||e.disabled||!e.getClientRects().length)return null;e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.width>0&&r.height>0&&e.contains(document.elementFromPoint(x,y))?[x,y]:null})()');
     if(point)break;await sleep(30);
   }
   if(!point) {
     console.log("Hit-test diagnostics",await ev('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e)return {missing:true,body:document.body.innerText.slice(-1200)};const r=e.getBoundingClientRect(),t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2),p=e.closest("[role=dialog]");return {disabled:e.disabled,rect:r.toJSON(),hit:t?.outerHTML.slice(0,250),dialog:p?.getBoundingClientRect().toJSON(),style:p?{position:getComputedStyle(p).position,z:getComputedStyle(p).zIndex,transform:getComputedStyle(p).transform,overflow:getComputedStyle(p).overflow}:null,body:document.body.innerText.slice(-1200)}})()'));
     const capture=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
     await writeFile('/tmp/hr-group-browser-failure.png',Buffer.from(capture.data,'base64'));
   }
   assert(point,'Control must be visible and clickable: '+sel);
   const [x,y]=point;
   await c('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
   await c('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
 };
 await c('Page.enable');await c('Runtime.enable');await c('Log.enable');await c('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});

 await c('Page.navigate',{url:'http://127.0.0.1:'+app.port+'/notepad/'+app.viewToken+'?scope='+encodeURIComponent('/projects/demo')+'&route=admission'});
 for(let i=0;i<100;i++){if(await ev('document.querySelectorAll(".admission-card").length===2'))break;await sleep(75)}
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),2);

 const faces = await ev('(()=>[...document.querySelectorAll(".admission-card")].map(card=>{const summary=card.querySelector("[data-slot=collapsible-trigger]"),id=summary.querySelector(".admission-short-id"),header=summary.querySelector(".admission-card-header");return {id:id.title,x:id.getBoundingClientRect().left,headerX:header.getBoundingClientRect().left,open:summary.getAttribute("aria-expanded")==="true"}}))()');
 assert(faces.every(face=>face.id.length===36&&face.x>face.headerX&&!face.open));
 assert.equal(await ev('document.querySelectorAll(".admission-card[data-slot=card]").length'),2);
 assert.equal(await ev('document.querySelectorAll(".admission-card .admission-state[data-slot=badge]").length'),2);
 assert(await ev('Boolean(document.querySelector("#admission-page [data-slot=select-trigger]"))'));
 assert(await ev('Boolean(document.querySelector("#admission-search[data-slot=input]"))'));
 const filterLayout=await ev(`(()=>{const label=document.getElementById("hr-settings-admission-filter-label");const button=document.querySelector("#admission-page [data-slot=select-trigger]");const range=document.createRange();range.selectNodeContents(label);return {labelRight:range.getBoundingClientRect().right,buttonLeft:button.getBoundingClientRect().left}})()`);
 assert(filterLayout.labelRight+4<=filterLayout.buttonLeft,"Show label must not overlap the filter");
 await click('.admission-card [data-slot=collapsible-trigger]');
 await click('.admission-card .admission-feedback [data-slot=collapsible-trigger]');
 await click('.admission-card .admission-feedback textarea');
 await c('Input.insertText',{text:'Retain this draft'});
 const firstId=await ev('document.querySelector(".admission-short-id").title');
 const added=await fetch('http://127.0.0.1:'+app.port+'/api/notepad?scope='+encodeURIComponent('/projects/demo'),{method:'POST',headers:{'x-human-review-token':app.token,'content-type':'application/json'},body:JSON.stringify({text:'Third submission'})});
 assert.equal(added.status,202);
 await ev('window.hrAdmission.refresh()');
 for(let i=0;i<100;i++){if(await ev('document.querySelectorAll(".admission-card").length===3'))break;await sleep(50)}
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),3);
 assert.equal(await ev('document.activeElement.value'),'Retain this draft');
 assert.equal(await ev('document.activeElement.closest(".admission-card").querySelector(".admission-short-id").title'),firstId);

 await ev('(()=>{const s=document.getElementById("admission-search");s.value="no-match-xyz";s.dispatchEvent(new Event("input",{bubbles:true}));})()');
 for(let i=0;i<100;i++){if(await ev('!document.querySelector(".admission-card")'))break;await sleep(30)}
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),0);
 await ev('(()=>{const s=document.getElementById("admission-search");s.value='+JSON.stringify(firstId.toUpperCase())+';s.dispatchEvent(new Event("input",{bubbles:true}));})()');
 for(let i=0;i<100;i++){if(await ev('document.querySelector(".admission-feedback textarea")?.value==="Retain this draft"'))break;await sleep(30)}
 assert.equal(await ev('document.querySelector(".admission-card [data-slot=collapsible-trigger]").getAttribute("aria-expanded")'),'true');
 assert.equal(await ev('document.querySelector(".admission-feedback textarea").value'),'Retain this draft');
 assert(await ev('Boolean(document.querySelector(".admission-criteria [data-slot=badge]"))'));
 assert.equal(await ev('getComputedStyle(document.querySelector(".admission-criteria [data-slot=badge]")).fontSize'),'12px');
 await ev('Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async value=>{window.copiedSubmission=value}}})');
 await click('.admission-card .note-copy-id');
 assert.equal(await ev('window.copiedSubmission'),firstId);
 await click('.admission-card .note-copy-reference');
 assert.equal(await ev('window.copiedSubmission'),'Human Review submission: '+firstId+'\nProject: /projects/demo');
 await click('.admission-card .note-copy-content');
 assert.match(await ev('window.copiedSubmission'),/AI review: uncertain/);
 await ev('Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async()=>{throw new Error("Denied")}}})');
 await click('.admission-card .note-copy-id');
 for(let i=0;i<100;i++){if(await ev('document.activeElement.classList.contains("admission-copy-fallback")'))break;await sleep(30)}
 assert.equal(await ev('document.activeElement.value'),firstId);
 assert.equal(await ev('document.activeElement.selectionEnd-document.activeElement.selectionStart'),firstId.length);
 if(process.env.HR_P04_SCREENSHOT) {
  const capture=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
  await writeFile(process.env.HR_P04_SCREENSHOT,Buffer.from(capture.data,'base64'));
 }

 // Reevaluate without changing content, consuming a revision, or losing the draft.
 const reviewBase='http://127.0.0.1:'+app.port;
 const reviewHeaders={'x-human-review-token':app.token,'x-human-review-decision':app.humanToken,'content-type':'application/json'};
 const currentReview=async()=> (await (await fetch(reviewBase+'/api/notepad/admission',{headers:reviewHeaders})).json()).submissions.find(item=>item.id===firstId);
 const beforeRetry=await currentReview();
 heldSubmission=beforeRetry.text;
 await click('.admission-card [data-decision-action=reevaluate]');
 for(let i=0;i<100;i++){
   if(releaseReview && (await currentReview()).state==='queued' && await ev('Boolean(document.querySelector(".admission-state[data-state=queued]"))'))break;
   await sleep(40);
 }
 assert(releaseReview,'Reevaluation must invoke the reviewer again');
 const queued=await currentReview();
 assert.equal(queued.state,'queued');
 assert.equal(queued.review,null);
 assert.equal(queued.revision,beforeRetry.revision);
 assert.equal(queued.reviewRound,(beforeRetry.reviewRound??0)+1);
 assert.equal(await ev('document.querySelectorAll(".admission-card .admission-actions").length'),0);
 assert.equal(await ev('document.querySelectorAll(".admission-card .admission-verdict").length'),0);
 heldSubmission=undefined;releaseReview();
 for(let i=0;i<100;i++){
   if((await currentReview()).state==='awaiting-human' && await ev('Boolean(document.querySelector(".admission-state[data-state=awaiting-human]"))'))break;
   await sleep(40);
 }
 const reviewedAgain=await currentReview();
 assert.equal(reviewedAgain.state,'awaiting-human');
 assert.equal(reviewedAgain.history.at(-1).action,'reevaluate');
 assert.equal(reviewedAgain.history.at(-1).actor,'human');
 assert.deepEqual(reviewedAgain.history.at(-1).review,beforeRetry.review);
 assert.equal(reviewedAgain.text,beforeRetry.text);
 const stale=await fetch(reviewBase+'/api/notepad/admission/'+firstId+'/decision',{method:'POST',headers:reviewHeaders,body:JSON.stringify({action:'approve',revision:beforeRetry.revision,reviewRound:beforeRetry.reviewRound??0})});
 assert.equal(stale.status,400);
 if(await ev('document.querySelector(".admission-card [data-slot=collapsible-trigger]").getAttribute("aria-expanded")')!=='true')await click('.admission-card [data-slot=collapsible-trigger]');
 assert.equal(await ev('document.querySelector(".admission-feedback textarea").value'),'Retain this draft');
 assert.match(await ev('document.querySelector(".admission-card-summary").textContent'),/Evaluation 2/);
 console.log("Reevaluate: real browser, original ID/revision, previous verdict audit, stale-decision rejection, retained draft PASS");
 await click('.admission-card [data-decision-action=approve]');
 for(let i=0;i<100&&await ev('document.querySelectorAll(".admission-card").length')!==0;i++)await sleep(50);
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),0);
 await ev('(()=>{const s=document.getElementById("admission-search");s.value="";s.dispatchEvent(new Event("input",{bubbles:true}));})()');
 for(let i=0;i<100&&await ev('document.querySelectorAll(".admission-card").length')!==2;i++)await sleep(50);
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),2);
 await click('#admission-page [data-slot=select-trigger]');
 await sleep(150);
 await click('[role=option][data-value=history]');
 await click('.admission-card [data-slot=collapsible-trigger]');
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
 for(let i=0;i<100;i++){if(await ev('!document.getElementById("admission-history-dialog").open && !document.querySelector(".admission-card")'))break;await sleep(30)}
 assert.equal(await ev('document.getElementById("admission-history-dialog").open'),false);
 await click('#admission-page [data-slot=select-trigger]');
 await sleep(150);
 await click('[role=option][data-value=deleted]');
 assert.equal(await ev('document.getElementById("admission-filter").value'),'deleted');
 const deletedCard='.admission-card:has([data-history-action=restore])';
 if(await ev('document.querySelector('+JSON.stringify(deletedCard+' [data-slot=collapsible-trigger]')+')?.getAttribute("aria-expanded")')!=='true') await click(deletedCard+' [data-slot=collapsible-trigger]');
 await click('[data-history-action=restore]');
 assert.equal(await ev('document.getElementById("admission-history-dialog").open'),true,"Restore opens confirmation");
 assert.match(await ev('document.getElementById("admission-history-title").textContent'),/Restore/);
 await click('#admission-history-confirm');
 for(let i=0;i<100;i++){if(await ev('!document.querySelector(".admission-card")'))break;await sleep(30)}
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),0);
 assert(!(await notes()).some(n=>n.id===id));
 await click('[data-route=settings]');
 await click('[data-settings-view=appearance]');
 await click('#settings-appearance [data-slot=select-trigger]');
 await sleep(150);
 await click('[role=option][data-value=dark]');
 for(let i=0;i<100;i++){if(await ev('document.documentElement.dataset.theme==="dark"'))break;await sleep(50)}
 assert.equal(await ev('document.documentElement.dataset.theme'),'dark');
 await click('button[data-route=needs-you]');
 await click('#admission-page [data-slot=select-trigger]');
 await sleep(150);
 await click('[role=option][data-value=pending]');
 assert.equal(await ev('document.getElementById("admission-filter").value'),'pending');
 await click('.admission-card [data-slot=collapsible-trigger]');
 await click('.admission-card .admission-feedback [data-slot=collapsible-trigger]');
 await click('.admission-card .admission-feedback textarea');
 await c('Input.insertText',{text:'Clarify this request'});
 const revisionId=await ev('document.querySelector(".admission-short-id").title');
 const submissions=async()=> (await (await fetch('http://127.0.0.1:'+app.port+'/api/notepad/admission',{headers:{'x-human-review-token':app.token}})).json()).submissions;
 if(process.env.HR_P04_SCREENSHOT) {
   const capture=await c('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
   await writeFile(process.env.HR_P04_SCREENSHOT.replace(/\.png$/,'-dark.png'),Buffer.from(capture.data,'base64'));
 }
 await click('.admission-card [data-decision-action=regenerate]');
 for(let i=0;i<100;i++){if((await submissions()).some(item=>item.id===revisionId&&item.state==='revising'))break;await sleep(30)}
 const revising=(await submissions()).find(item=>item.id===revisionId);
 assert.equal(revising.state,'revising');assert.equal(revising.feedback,'Clarify this request');assert(revising.handoffId);
 const revisionCard='.admission-card:has(.admission-short-id[title="'+revisionId+'"])';
 const revisingCard=revisionCard+':has([data-history-action=cancel-revision])';
 await click(revisingCard+' [data-slot=collapsible-trigger]');
 await click(revisingCard+' [data-history-action=cancel-revision]');
 await click('#admission-history-confirm');
 for(let i=0;i<100;i++){if((await submissions()).some(item=>item.id===revisionId&&item.state!=='revising'))break;await sleep(30)}
 assert.notEqual((await submissions()).find(item=>item.id===revisionId).state,'revising');
 // A real failed submission must be retried by saving a different reviewer, not Regenerate.
 const failedResponse=await fetch('http://127.0.0.1:'+app.port+'/api/notepad?scope='+encodeURIComponent('/projects/demo'),{method:'POST',headers:{'x-human-review-token':app.token,'content-type':'application/json'},body:JSON.stringify({text:'Incomplete review fixture'})});
 assert.equal(failedResponse.status,202);
 const failedId=(await failedResponse.json()).submission.id;
 const failedCard='.admission-card:has(.admission-short-id[title="'+failedId+'"])';
 for(let i=0;i<100;i++){if((await submissions()).some(item=>item.id===failedId&&item.reviewFailed))break;await sleep(30)}
 assert.equal((await submissions()).find(item=>item.id===failedId).review.failureCode,'INCOMPLETE_JSON');
 await ev('window.hrAdmission.refresh()');
 await click(failedCard+' [data-slot=collapsible-trigger]');
 assert.match(await ev('document.querySelector('+JSON.stringify(failedCard+' .admission-verdict')+').textContent'),/^Review incomplete$/);
 assert.match(await ev('document.querySelector('+JSON.stringify(failedCard)+').textContent'),/Automatically retries/);
 await click('[data-route=settings]');
 await click('[data-settings-view=notepad]');
 await click('#settings-notepad [data-hr-field=provider] [data-slot=select-trigger]');
 await click('[role=option][data-value=compatible]');
 await click('#reviewer-model-ui [role=combobox]');
 await c('Input.insertText',{text:'replacement-model'});
 await click('#reviewer-settings [type=submit]');
 for(let i=0;i<100;i++){if((await submissions()).some(item=>item.id===failedId&&item.reviewer?.provider==='compatible'&&item.reviewFailed===false&&item.state==='awaiting-human'))break;await sleep(30)}
 const recovered=(await submissions()).find(item=>item.id===failedId);
 assert.equal(recovered.reviewer.provider,'compatible');
 assert.equal(recovered.reviewFailed,false);
 assert.equal(recovered.state,'awaiting-human');
 assert.equal(recovered.revision,1);
 assert.equal(recovered.history.at(-1).action,'retry-review');
 await click('button[data-route=needs-you]');
 await ev('window.hrAdmission.refresh()');
 for(let i=0;i<100;i++){if(await ev('document.querySelector('+JSON.stringify(failedCard+' .admission-verdict')+')?.textContent.includes("60% confidence")'))break;await sleep(30)}
 assert.match(await ev('document.querySelector('+JSON.stringify(failedCard+' .admission-verdict')+').textContent'),/60% confidence/);
 // Seed 45 submissions to exercise the actual React page boundary.
 const endpoint='http://127.0.0.1:'+app.port+'/api/notepad/admission';
 const headers={'x-human-review-token':app.token,'x-human-review-decision':app.humanToken,'content-type':'application/json'};
 await fetch(endpoint+'/settings',{method:'PATCH',headers,body:JSON.stringify({reviewerEnabled:false})});
 const ids=[];
 for(let i=0;i<45;i++){
   const response=await fetch('http://127.0.0.1:'+app.port+'/api/notepad?scope='+encodeURIComponent(i%2?'/projects/pagination/a/demo':'/projects/pagination/b/demo'),{method:'POST',headers,body:JSON.stringify({author:'agent',text:'Pagination browser fixture '+i})});
   assert.equal(response.status,202);
   ids.push((await response.json()).submission.id);
 }
 await ev('window.hrAdmission.refresh()');
 await ev('(()=>{const e=document.getElementById("admission-search");const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;set.call(e,"Pagination browser fixture");e.dispatchEvent(new Event("input",{bubbles:true}));})()');
 const waitPage=async range=>{
   for(let i=0;i<100;i++){if(await ev('document.getElementById("admission-page-range").textContent==='+JSON.stringify(range)))return;await sleep(30)}
   assert.fail("Unexpected page range: "+range);
 };
 await waitPage("1–20 of 45");
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),20);
 assert.equal(await ev('document.getElementById("admission-page").scrollHeight<=document.getElementById("admission-page").clientHeight+1'),true);
 const initialId=await ev('document.querySelector(".admission-short-id").title');
 await click('.admission-card [data-slot=collapsible-trigger]');
 await click('.admission-card .hr-feedback-trigger');
 await click('.admission-card textarea[aria-label="Revision feedback"]');
 await c('Input.insertText',{text:"Keep page draft"});
 await ev('document.getElementById("admission-results").scrollTop=500');
 assert.equal(await ev('document.getElementById("admission-pagination").getBoundingClientRect().top<document.getElementById("admission-results").getBoundingClientRect().top'),true);
 await click('#admission-next-page');await waitPage("21–40 of 45");
 await click('#admission-last-page');await waitPage("41–45 of 45");
 assert.equal(await ev('document.querySelectorAll(".admission-card").length'),5);
 await click('#admission-first-page');await waitPage("1–20 of 45");
 assert.equal(await ev('document.querySelector(".admission-short-id").title'),initialId);
 assert.equal(await ev(`document.querySelector(".admission-card textarea[aria-label='Revision feedback']").value`),"Keep page draft");
 const chooseSubmissionControl=async(id,value)=>{
   const trigger='#hr-settings-'+id;
   await click(trigger);await sleep(150);
   await click('[role=option][data-value="'+value+'"]');
   await sleep(200);
   assert.equal(await ev('document.getElementById('+JSON.stringify(id)+').value'),value);
 };
 const getPageIds=()=>ev('Array.from(document.querySelectorAll(".admission-short-id"),e=>e.title)');
 const readAllPages=async()=>{
   const all=[];
   for(let index=0;index<3;index++){
     if(index){await click('#admission-next-page');await waitPage(index===1?"21–40 of 45":"41–45 of 45");await sleep(100)}
     all.push(...await getPageIds());
   }
   return all;
 };
 const newest=await readAllPages();
 const snapshot=await (await fetch(endpoint,{headers})).json();
 const dates=new Map(snapshot.submissions.map(item=>[item.id,Date.parse(item.updatedAt)]));
 const oldest=newest.slice().sort((a,b)=>dates.get(a)-dates.get(b));
 await chooseSubmissionControl("admission-sort","oldest");
 await waitPage("1–20 of 45");
 assert.deepEqual(await readAllPages(),oldest);
 await chooseSubmissionControl("admission-group","project");
 await waitPage("1–20 of 45");
 assert.equal(await ev('document.querySelector(".admission-group-heading").textContent'),"/projects/pagination/a/demo");
 const grouped=await readAllPages();
 assert.deepEqual(grouped,oldest.filter(id=>ids.indexOf(id)%2===1).concat(oldest.filter(id=>ids.indexOf(id)%2===0)));
 await chooseSubmissionControl("admission-group","status");
 assert.equal(await ev('document.querySelector(".admission-group-heading").textContent'),"Needs decision");
 await chooseSubmissionControl("admission-group","kind");
 assert.equal(await ev('document.querySelector(".admission-group-heading").textContent'),"Note");
 await chooseSubmissionControl("admission-group","none");
 await chooseSubmissionControl("admission-sort","newest");
 assert.equal(await ev('document.querySelector(".admission-short-id").title'),initialId);
 assert.equal(await ev(`document.querySelector(".admission-card textarea[aria-label='Revision feedback']").value`),"Keep page draft");
 console.log("Submission sorting and all grouping modes across pages PASS");

 await ev('(()=>{const e=document.getElementById("admission-search");const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;set.call(e,'+JSON.stringify(ids[0])+');e.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await waitPage("1–1 of 1");
 assert.equal(await ev('document.querySelector(".admission-short-id").title'),ids[0]);
 console.log("45 submissions: bounded cards, fixed pagination, full-history ID search, preserved feedback PASS");

 // Persistent review grouping and hierarchical selection span page boundaries.
 const groupResult=await fetch(endpoint+'/groups',{method:'POST',headers,body:JSON.stringify({action:'create',name:'Batch across pages',submissionIds:ids.slice(0,23)})});
 assert.equal(groupResult.status,200);
 const reviewGroup=(await groupResult.json()).group;
 const groupHeader='[data-review-group-heading="'+reviewGroup.id+'"]';
 const selectedText=()=>ev('document.querySelector(".review-selection-toolbar [role=status]").textContent');
 const waitFor=async expression=>{for(let i=0;i<120;i++){if(await ev(expression))return;await sleep(30)}throw Error("Timed out: "+expression)};
 await ev('window.hrAdmission.refresh()');
 await ev('(()=>{const e=document.getElementById("admission-search");const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;set.call(e,"Pagination browser fixture");e.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await chooseSubmissionControl("admission-group","review");
 await waitPage("1–20 of 45");
 await click(groupHeader+' input[type=checkbox]');
 assert.equal(await selectedText(),"23 selected · 3 outside current page");
 const firstPageIds=await getPageIds();
 assert(firstPageIds.every(id=>ids.slice(0,23).includes(id)));
 const selectCard=id=>'[data-review-select="'+id+'"]';
 await click(selectCard(firstPageIds[0]));
 assert.equal(await ev('document.querySelector('+JSON.stringify(groupHeader+' input')+').indeterminate'),true);
 await click(groupHeader+' input[type=checkbox]');
 assert.equal(await selectedText(),"23 selected · 3 outside current page");
 await click(groupHeader+' button[aria-expanded=true]');
 await waitFor('document.querySelectorAll(".admission-card").length===0');
 await click(groupHeader+' button[aria-expanded=false]');
 await waitFor('document.querySelectorAll(".admission-card").length===20');
 await click("[data-clear-selection]");
 await waitFor('document.querySelector(".review-selection-toolbar [role=status]").textContent==="0 selected"');
 for(const id of firstPageIds.slice(0,2)) await click(selectCard(id));
 await click('[data-review-batch=approve]');
 await click('#review-batch-confirm');
 const approvedIds=firstPageIds.slice(0,2);
 for(let i=0;i<100;i++){
   const rows=(await (await fetch(endpoint,{headers})).json()).submissions;
   if(approvedIds.every(id=>rows.find(x=>x.id===id)?.state==="published"))break;
   await sleep(40);
 }
 const afterBatch=(await (await fetch(endpoint,{headers})).json()).submissions;
 assert(approvedIds.every(id=>afterBatch.find(x=>x.id===id)?.state==="published"));
 assert.equal(afterBatch.find(x=>x.id===firstPageIds[2]).state,"awaiting-human");
 await waitFor('!document.querySelector("#review-batch-confirm")');
 const recipients=["/projects/dispatch/alpha","/projects/dispatch/beta"];
 for(const scope of recipients){
   const r=await fetch('http://127.0.0.1:'+app.port+'/api/notepad?scope='+encodeURIComponent(scope),{method:'POST',headers,body:JSON.stringify({text:'Destination fixture'})});
   assert.equal(r.status,201);
 }
 await ev('window.hrAdmission.refresh()');
 await chooseSubmissionControl("admission-filter","all");
 await waitFor('Array.from(document.querySelectorAll(".admission-short-id"),e=>e.title).includes('+JSON.stringify(approvedIds[0])+')');
 for(const id of approvedIds) await click(selectCard(id));
 await click('[data-review-batch=dispatch]');
 const destinationCheck=(id,scope)=>'[data-dispatch-note="'+id+'"] input[data-destination="'+scope+'"]';
 await click(destinationCheck(approvedIds[0],recipients[0]));
 await click(destinationCheck(approvedIds[0],recipients[1]));
 await click(destinationCheck(approvedIds[1],recipients[1]));
 await click('#review-batch-confirm');
 await waitFor('!document.querySelector("#review-batch-confirm")');
 const result=(await(await fetch(endpoint,{headers})).json()).dispatches.find(x=>x.deliveries.some(d=>d.submissionIds.includes(approvedIds[0])));
 assert(result);
 assert.deepEqual(result.deliveries.find(d=>d.destination===recipients[0]).submissionIds,[approvedIds[0]]);
 assert.deepEqual(new Set(result.deliveries.find(d=>d.destination===recipients[1]).submissionIds),new Set(approvedIds));
 const receipt=result.deliveries.find(d=>d.destination===recipients[0]);
 const ack=await fetch('http://127.0.0.1:'+app.port+'/api/notepad/ack?scope='+encodeURIComponent(recipients[0]),{method:'POST',headers,body:JSON.stringify({handoffId:receipt.handoffId})});
 assert.equal(ack.status,200);
 await ev('window.hrAdmission.refresh()');
 await waitFor('document.querySelector('+JSON.stringify('[data-review-receipt="'+receipt.handoffId+'"]')+')?.textContent.includes("Acknowledged")');
 console.log("Persistent review groups: cross-page selection, mixed state, collapse, independent batch decisions, destination mapping, receipt acknowledgement PASS");
 assert.deepEqual(errors,[]);
 console.log('Saving reviewer switches incomplete submission to successful review; same ID, revision and human gate PASS');
 console.log('1920x1080 UIAble Submission Review: cards, badges, search, filter, refresh focus, draft, copy fallback, approval and history confirmation PASS');
}finally{ws?.close();chrome.kill();app.dispose();app.server.close();await rm(temp,{recursive:true,force:true}).catch(()=>{})}
