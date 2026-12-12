import {spawn} from 'node:child_process';
import {mkdtemp,readFile,rm,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url)).replace(/\/$/,'');
const temp=await mkdtemp(join(tmpdir(),'hr-sticky-browser-'));
process.env.HUMAN_REVIEW_STATE_DIR=join(temp,'state');
const {start}=await import(root+'/src/server.js');

const {NotepadStore}=await import(root+'/src/notepad/store.js');
const owner=join(temp,"project");
await mkdir(owner);
const longBody=Array.from({length:100},(_,i)=>"Record line "+(i+1)+" — verify the original work.").join("\n");
const longText=title=>title+"\n\n"+longBody.slice(0,3800);
const store=new NotepadStore();
const note=store.add(owner,longText("Long notebook record"),"user");
store.changeGroups(owner,{action:"assign",name:"Priority test group",noteIds:[note.id]});
const source=store.add(join(temp,"source"),longText("Long incoming issue"),"user");
const report=store.reportIssue(join(temp,"source"),source.id,owner,{expected:"Works",actual:"Fails",steps:longBody.slice(0,3800)});
let app=await start(0,{reviewRunner:async()=>({verdict:"uncertain",confidence:0,summary:"Check intent",checks:{intent:"unknown",unfinished:"pass",actionable:"pass",unique:"pass"},judgments:{intent_yes:.61,intent_no:.42,unfinished_yes:.92,unfinished_no:.03,actionable_yes:.87,actionable_no:.09,unique_yes:.95,unique_no:.01}})});
const base="http://127.0.0.1:"+app.port;
const headers={"x-human-review-token":app.token,"x-human-review-decision":app.humanToken,"content-type":"application/json"};
async function api(path,body,method="POST",human=true){
 const r=await fetch(base+path,{method:body===undefined?"GET":method,headers:human?headers:{"x-human-review-token":app.token,"content-type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
 assert(r.ok,await r.clone().text());return r.json();
}
const endpoint="/api/notepad/admission";
for(const title of ["First long submission","Second long submission"]){
 await api("/api/notepad?scope="+encodeURIComponent(owner),{text:longText(title)}, "POST",false);
}
for(let i=0;i<100;i++){if((await api(endpoint)).submissions.filter(s=>s.state==="awaiting-human").length===2)break;await new Promise(r=>setTimeout(r,30))}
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
 const ev=async expression=>{const r=await c('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
 const click=async sel=>{
   let point;
   for(let i=0;i<100;i++){
     point=await ev('(()=>{const e=document.querySelector('+JSON.stringify(sel)+');if(!e||e.disabled||!e.getClientRects().length)return null;e.scrollIntoView({block:"center"});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.width>0&&r.height>0&&e.contains(document.elementFromPoint(x,y))?[x,y]:null})()');
     if(point)break;await sleep(30);
   }
   assert(point,'Control must be visible and clickable: '+sel);
   const [x,y]=point;
   await c('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
   await c('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});
 };
 await c('Page.enable');await c('Runtime.enable');await c('Log.enable');await c('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});

 const wait=async expression=>{for(let i=0;i<120;i++){if(await ev(expression))return;await sleep(30)}throw Error("Timed out: "+expression)};
 const navigate=async route=>{await c("Page.navigate",{url:base+"/notepad/"+app.viewToken+"?scope="+encodeURIComponent(owner)+"&route="+route});};
 const visible=async selectors=>{
   for(const selector of selectors){
     const result=await ev(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return {found:false};const r=e.getBoundingClientRect();return {hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),fullyVisible:r.width>0&&r.height>0&&r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth}})()`);
     assert(result.hit&&result.fullyVisible,selector+" must remain visible without scrolling: "+JSON.stringify(result));
   }
 };
 await navigate("needs-you");
 await wait('document.getElementById("admission-page")?.hidden===false');
 await click('button[data-route="inbox"]');
 await wait('document.getElementById("workspace-page")?.hidden===false&&document.getElementById("workspace-read-status").textContent==="Workspace loaded"');
 assert.equal(await ev('new URL(location.href).searchParams.get("route")'),"inbox");
 assert.equal(await ev('document.querySelectorAll("[data-workspace-record]").length'),3);
 assert.equal(await ev('document.querySelector("button[data-route=conversations]")===null'),true);
 await click("#sidebar-brand-toggle");
 await click("#projects-toggle");
 await wait('Boolean(document.querySelector(".project-shortcut[title="+JSON.stringify('+JSON.stringify(owner)+')+"]"))');
 await click('.project-shortcut[title='+JSON.stringify(owner)+']');
 await wait('document.getElementById("workspace-page")?.hidden===false&&document.getElementById("workspace-read-status").textContent==="Workspace loaded"');
 assert.equal(await ev('new URL(location.href).searchParams.get("route")'),"inbox");
 assert.equal(await ev('document.getElementById("workspace-title").textContent'),"Inbox");
 assert.equal(await ev('[...document.querySelectorAll("[data-workspace-record]")].every(e=>JSON.parse(e.dataset.workspaceRecord)[0]==='+JSON.stringify(owner)+')'),true);
 await click('button[data-route="needs-you"]');
 await wait('document.getElementById("admission-page")?.hidden===false');
 console.log("Unified Inbox: direct record access, project filter, and separate submission review PASS");
 await wait('document.querySelectorAll(".admission-card").length===2');
 const cards=await ev('[...document.querySelectorAll(".admission-card .admission-short-id")].map(e=>e.title)');
 const selector=id=>'.admission-card:has(.admission-short-id[title="'+id+'"])';
 await click(selector(cards[0])+" .admission-card-summary");
 await click(selector(cards[1])+" .admission-card-summary");
 await wait('document.querySelectorAll(".admission-card-summary[aria-expanded=true]").length===2');
 const probabilities=await ev('Array.from(document.querySelectorAll(".admission-probabilities tr[data-criterion=intent]"),row=>({values:Array.from(row.cells,cell=>cell.textContent),visible:row.getBoundingClientRect().height>0}))');
 assert.equal(probabilities.length,2);
 assert(probabilities.every(row=>row.visible&&row.values[1]==="61%"&&row.values[2]==="42%"&&row.values[3]==="unknown"));
 console.log("Uncertain submissions: raw model probabilities visible in both expanded cards PASS");

 const geometry=async(id)=>ev(`(()=>{const pane=document.getElementById("admission-results"), card=document.querySelector(${JSON.stringify(selector(id))}), bar=card.querySelector(".admission-actions"), bounds=bar?.closest(".hr-sticky-actions")||bar, r=bounds.getBoundingClientRect(), p=pane.getBoundingClientRect(), b=card.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height,viewport:p.top,cardBottom:b.bottom,cardTop:b.top,scroll:pane.scrollTop,position:getComputedStyle(bounds).position}})()`);
 await ev('document.getElementById("admission-results").scrollTop=0');
 const first=await geometry(cards[0]);
 assert.equal(first.position,"sticky","Submission actions must stick to their own card");
 await ev('document.getElementById("admission-results").scrollTop=300');
 const middle=await geometry(cards[0]);
 assert(Math.abs(middle.top-middle.viewport)<=3,"First toolbar remains at scrollport top");
 assert(middle.bottom<=middle.cardBottom+2);
 await visible([selector(cards[0])+" .note-copy-id",selector(cards[0])+" .hr-feedback-trigger"]);
 await ev(`(()=>{const p=document.getElementById("admission-results"),card=document.querySelector(${JSON.stringify(selector(cards[0]))});p.scrollTop+=card.getBoundingClientRect().bottom-p.getBoundingClientRect().top-20})()`);
 const end=await geometry(cards[0]);
 assert(end.bottom<=end.cardBottom+2 && end.top<end.viewport,"Outgoing toolbar leaves with its card");
 await ev(`(()=>{const p=document.getElementById("admission-results"),card=document.querySelector(${JSON.stringify(selector(cards[1]))});p.scrollTop+=card.getBoundingClientRect().top-p.getBoundingClientRect().top+300})()`);
 const next=await geometry(cards[1]);
 assert(Math.abs(next.top-next.viewport)<=3,"Next toolbar takes over");
 assert.equal(await ev('document.querySelectorAll(".admission-card .admission-actions button[data-decision-action=approve]").length'),2);
 // A pinned button must still invoke the record it belongs to.
 const button=selector(cards[1])+' [data-decision-action="reevaluate"]';
 const point=await ev(`(()=>{const e=document.querySelector(${JSON.stringify(button)}),r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}})()`);
 assert(point.hit,"Pinned action must be hit-testable");
 await c("Input.dispatchMouseEvent",{type:"mousePressed",x:point.x,y:point.y,button:"left",clickCount:1});
 await c("Input.dispatchMouseEvent",{type:"mouseReleased",x:point.x,y:point.y,button:"left",clickCount:1});
 for(let i=0;i<100;i++){if((await api(endpoint)).submissions.find(s=>s.id===cards[1]).reviewRound===1)break;await sleep(30)}
 const current=(await api(endpoint)).submissions;
 assert.equal(current.find(s=>s.id===cards[1]).reviewRound,1);
 assert.equal(current.find(s=>s.id===cards[0]).reviewRound??0,0);
 console.log("Submission cards: pinning, boundary release, target identity PASS");
 await navigate("notes");
 await wait('Boolean(document.querySelector(".note-summary"))');
 await click(".note-summary");
 await wait('Boolean(document.querySelector(".note-disclosure[open] .note-actions"))');
 const noteGeometry=await ev(`(()=>{const p=document.querySelector(".note-disclosure[open] .note-expanded"),bar=p.querySelector(".hr-sticky-actions")||p.querySelector(".note-actions");p.scrollTop=300;return {scroll:p.scrollTop,top:bar.getBoundingClientRect().top,viewport:p.getBoundingClientRect().top,position:getComputedStyle(bar).position}})()`);
 assert(noteGeometry.scroll>0,"Long note detail must scroll");
 assert.equal(noteGeometry.position,"sticky","Notebook actions must pin in detail pane");
 assert(Math.abs(noteGeometry.top-noteGeometry.viewport)<=3);
 const hit=await ev('(()=>{const e=document.querySelector(".note-disclosure[open] .edit-note"),r=e.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {hit:e.contains(target),rect:r.toJSON(),target:target?.outerHTML.slice(0,200),ancestors:[e,...(function*(a){while(a.parentElement){a=a.parentElement;yield a}})(e)].slice(0,9).map(a=>({tag:a.tagName,cls:a.className,rect:a.getBoundingClientRect().toJSON(),overflow:getComputedStyle(a).overflow,z:getComputedStyle(a).zIndex}))}})()');
 assert(hit.hit,JSON.stringify(hit));
 await visible([".note-disclosure[open] .note-priority-field select",".note-disclosure[open] .note-copy-id",".note-disclosure[open] .note-copy-content"]);

 console.log("Notebook detail: action header remains visible PASS");
 await navigate("owner-inbox");
 await wait('Boolean(document.querySelector(".inbox-report .note-summary"))');
 await click(".inbox-report .note-summary");
 const reportGeometry=await ev(`(()=>{const p=document.querySelector(".inbox-report .note-expanded"),bar=p.querySelector(".hr-sticky-actions");p.scrollTop=400;const r=bar.getBoundingClientRect(),v=p.getBoundingClientRect();return {scroll:p.scrollTop,top:r.top,viewport:v.top,position:getComputedStyle(bar).position,id:p.querySelector(".record-identifier code").textContent}})()`);
 assert(reportGeometry.scroll>0);
 assert.equal(reportGeometry.position,"sticky");
 assert(Math.abs(reportGeometry.top-reportGeometry.viewport)<=3);
 assert.equal(reportGeometry.id,report.id);
 await visible([".inbox-report .note-priority-field select",".inbox-report .note-copy-id",".inbox-report .view-source"]);

 console.log("Issue Inbox: report actions remain pinned PASS");
 await navigate("workspace");
 await wait('Boolean(document.querySelector("[data-workspace-record]"))');
 const recordSelector='[data-workspace-record='+JSON.stringify(JSON.stringify([owner,"notes",note.id]))+']';
 await wait('Boolean(document.querySelector('+JSON.stringify(recordSelector)+'))');
 const bandSelector='section:has('+recordSelector+') > .record-band';
 if(await ev('document.querySelector('+JSON.stringify(bandSelector)+')?.getAttribute("aria-expanded")==="false"')) await click(bandSelector);
 await click(recordSelector);
 await wait('Boolean(document.querySelector("#workspace-inspector .inspector-extra-actions"))');
 const inspector=await ev(`(()=>{const p=document.querySelector("#workspace-inspector .inspector-body"),bar=document.querySelector("#workspace-inspector .inspector-extra-actions");p.scrollTop=300;const r=bar.getBoundingClientRect(),v=p.getBoundingClientRect();return {scroll:p.scrollTop,visible:r.bottom<=v.top+1||r.top>=v.top&&r.bottom<=v.bottom,inside:p.contains(bar),height:r.height}})()`);
 assert(inspector.scroll>0);
 assert.equal(inspector.inside,false,"Workspace actions must stay outside the scrolling detail body");
 assert(inspector.visible);
 await visible(["#workspace-priority","#workspace-attention","#workspace-inspector .note-copy-id","#workspace-inspector .note-copy-content"]);

 console.log("Workspace inspector: fixed record actions PASS");
 await click("#workspace-inspector .detail-close");
 const pointForMenu=await ev(`(()=>{const r=document.querySelector(${JSON.stringify(recordSelector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
 await c("Input.dispatchMouseEvent",{type:"mousePressed",...pointForMenu,button:"right",clickCount:1});
 await c("Input.dispatchMouseEvent",{type:"mouseReleased",...pointForMenu,button:"right",clickCount:1});
 await wait('Boolean(document.querySelector(".record-context-menu"))');
 assert.equal(await ev('document.getElementById("workspace-inspector").hidden'),true);
 assert.deepEqual(await ev('[...document.querySelectorAll(".record-context-menu [role=menuitem]")].map(e=>e.textContent)'),["Edit note","Priority","Change group","Done","Send to agent","Copy reference","Delete note"]);
 await c("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape"});
 await c("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape"});
 // Exercise the browser's real popover near both viewport edges.
 await ev(`document.querySelector(${JSON.stringify(recordSelector)}).dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:innerWidth-2,clientY:innerHeight-2}))`);
 const menuBounds=await ev('(()=>{const e=document.querySelector(".record-context-menu"),r=e.getBoundingClientRect();return {open:e.matches(":popover-open"),inside:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}})()');
 assert(menuBounds.open&&menuBounds.inside,JSON.stringify(menuBounds));
 await ev('([...document.querySelectorAll(".record-context-menu [role=menuitem]")].find(e=>e.textContent==="Priority")).dataset.testPriority="true"');
 await click('[data-test-priority="true"]');
 const urgentSelector='[role="menuitemradio"][aria-checked="false"]';
 await ev('(()=>{const e=[...document.querySelectorAll('+JSON.stringify(urgentSelector)+')].find(e=>e.textContent==="Urgent");e.dataset.testUrgent="true"})()');
 await click('[data-test-urgent="true"]');
 await wait('Boolean(document.querySelector(".note-priority.priority-urgent"))');
 assert.equal(await ev('document.getElementById("workspace-inspector").hidden'),true);
 assert.equal((await api("/api/notepad?scope="+encodeURIComponent(owner))).notes.find(n=>n.id===note.id).priority,"urgent");
 await ev('(()=>{const e=document.getElementById("workspace-note-grouping");e.value="group";e.dispatchEvent(new Event("change",{bubbles:true}))})()');
 await wait('Array.from(document.querySelectorAll(".record-band")).some(e=>e.textContent.includes("Priority test group"))');
 await ev('(()=>{const e=[...document.querySelectorAll(".record-band")].find(e=>e.textContent.includes("Priority test group"));e.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:100,clientY:100}));const rename=[...document.querySelectorAll("[role=menuitem]")].find(e=>e.textContent==="Rename");rename.dataset.testRename="true"})()');
 assert.deepEqual(await ev('[...document.querySelectorAll(".record-context-menu [role=menuitem]")].map(e=>e.textContent)'),["Rename","Remove group"]);
 assert.equal(await ev('document.querySelector(".workspace-project-group > .note-group-section > .record-band")?.textContent'),"Priority test group · 1");
 await click('[data-test-rename="true"]');
 await wait('document.getElementById("workspace-group-dialog").open');
 assert.equal(await ev('document.getElementById("workspace-group-name").value'),"Priority test group");
 await click("#workspace-group-cancel");
 console.log("Note/group context menus: viewport containment, priority persistence, group identity PASS");

 const conversation=await api("/api/notepad/conversations?scope="+encodeURIComponent(owner),{requestId:"sticky-test",agent:"Test agent",title:"Long question fixtures",text:"Review the options",questions:[
 {id:"first",prompt:"Choose first",description:longBody.slice(0,1950),options:[{id:"a",label:"Option A"},{id:"b",label:"Option B"}]},
 {id:"second",prompt:"Choose second",description:longBody.slice(0,1950),options:[{id:"a",label:"Option A"},{id:"b",label:"Option B"}]}
 ]});
 const message=conversation.submission;
 for(let i=0;i<100;i++){if((await api(endpoint)).submissions.find(s=>s.id===message.id)?.state==="awaiting-human")break;await sleep(30)}
 await api(endpoint+"/"+message.id+"/decision",{action:"approve",revision:1});
 await navigate("conversations");
 await wait('Boolean(document.querySelector(".conversation-row"))&&document.getElementById("workspace-read-status").textContent==="Workspace loaded"');
 assert.equal(await ev('new URL(location.href).searchParams.get("route")'),"inbox");
 assert.equal(await ev('document.querySelector("#workspace-page").contains(document.querySelector(".conversation-row"))'),true);
 assert.equal(await ev('document.querySelectorAll("[data-workspace-record]").length'),3);
 const sharedQuery=async value=>ev('(()=>{const q=document.getElementById("workspace-query");q.value='+JSON.stringify(value)+';q.dispatchEvent(new Event("input",{bubbles:true}));})()');
 await sharedQuery("Long question fixtures");
 await wait('document.querySelectorAll(".conversation-row").length===1&&document.querySelectorAll("[data-workspace-record]").length===0');
 await sharedQuery("Long notebook record");
 await wait('document.querySelectorAll(".conversation-row").length===0&&document.querySelectorAll("[data-workspace-record]").length===1');
 await sharedQuery("");
 await wait('Boolean(document.querySelector(".conversation-row"))&&document.querySelectorAll("[data-workspace-record]").length===3');
 if(await ev('document.querySelector(".conversation-group")?.open===false')) await click(".conversation-group > summary");
 await click(".conversation-row");
 await wait('document.querySelectorAll(".conversation-question").length===2');
 const questionSelector="#question-"+message.id+"-first";
 await ev(`(()=>{const p=document.getElementById("conversation-messages"),q=document.querySelector(${JSON.stringify(questionSelector)});p.scrollTop+=q.getBoundingClientRect().top-p.getBoundingClientRect().top+300})()`);
 const questionGeometry=await ev(`(()=>{const q=document.querySelector(${JSON.stringify(questionSelector)}),p=document.getElementById("conversation-messages"),b=q.querySelector(".hr-sticky-actions")||q.querySelector("button[type=submit]").parentElement,r=b.getBoundingClientRect();return {position:getComputedStyle(b).position,top:r.top,viewport:p.getBoundingClientRect().top+parseFloat(getComputedStyle(p).paddingBlockStart),bottom:r.bottom,cardBottom:q.getBoundingClientRect().bottom}})()`);
 assert.equal(questionGeometry.position,"sticky","Question decision actions stay with their question");
 assert(Math.abs(questionGeometry.top-questionGeometry.viewport)<=3, JSON.stringify(questionGeometry));
 assert(questionGeometry.bottom<=questionGeometry.cardBottom+2);
 await click(questionSelector+' input[value="a"]');
 await click(questionSelector+' button[type=submit]');
 await wait('document.getElementById("conversation-question-count").textContent==="1 open question"');
 assert.equal(await ev('document.querySelector('+JSON.stringify(questionSelector+' .conversation-question-state')+').textContent'),'Answered');
 assert.equal(await ev('document.querySelector("#question-'+message.id+'-second .conversation-question-state").textContent'),'Open');
 assert.deepEqual(errors,[]);
 console.log("Inbox conversations: pinned question actions and question identity PASS");
}finally{ws?.close();chrome.kill();app.dispose();app.server.close();await rm(temp,{recursive:true,force:true}).catch(()=>{})}
