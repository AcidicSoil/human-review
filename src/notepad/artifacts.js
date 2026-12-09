import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sanitizeHtml from "sanitize-html";
import { atomicWrite } from "../state.js";
import { ensureStateDir, stateDir } from "../paths.js";
import { renderMarkdownPage } from "../review-shared/markdown.js";
import { NotepadStore } from "./store.js";

const types = {
  ".png":["Images","image/png"], ".jpg":["Images","image/jpeg"], ".jpeg":["Images","image/jpeg"],
  ".webp":["Images","image/webp"], ".gif":["Images","image/gif"], ".avif":["Images","image/avif"],
  ".mp4":["Videos","video/mp4"], ".webm":["Videos","video/webm"],
  ".html":["Pages","text/html"], ".htm":["Pages","text/html"],
  ".md":["Documents","text/markdown"], ".markdown":["Documents","text/markdown"],
  ".pdf":["Documents","application/pdf"], ".txt":["Other files","text/plain"], ".csv":["Other files","text/plain"],
  ".json":["Other files","text/plain"], ".tsv":["Other files","text/plain"],
};
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_PREVIEW_TEXT = 1024 * 1024;
const api = "/api/notepad/artifacts";
const filePath = () => path.join(stateDir(),"artifacts.json");
const identity = (...parts) => crypto.createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0,32);
function load() {
  try { return JSON.parse(fs.readFileSync(filePath(),"utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; return {files:[],preferences:{}}; }
}
function persist(data) { ensureStateDir(); atomicWrite(filePath(),JSON.stringify(data,null,2)); }
function classify(file) { return types[path.extname(file).toLowerCase()] || ["Other files","application/octet-stream"]; }
function sourceContext(owner, source, pages, notes) {
  if (source.type === "review") {
    const page = Object.hasOwn(pages, source.id) ? pages[source.id] : null;
    if (page && (page.reviewOwner || null) === owner) return {title:path.basename(page.file || page.url),text:"Registered review · "+(page.reviewMode || "dom")};
  }
  if (source.type === "note" || source.type === "report") {
    const found = notes.findNote(source.id);
    if (found?.owner === owner && found.inInbox === (source.type === "report")) return {title:found.note.text.split("\n")[0],text:found.note.text};
  }
  if (source.type === "handoff") {
    const handoff = notes.outbox(owner).find(item=>item.id===source.id);
    if (handoff) return {title:"Handoff "+source.id,text:(handoff.notes || []).map(note=>note.text).join("\n\n") || "Registered handoff"};
  }
  if (source.type === "project" && source.id === owner) return {title:path.basename(owner),text:"Explicitly registered project artifact."};
  return null;
}
function rows(data,pages) {
  const notes = new NotepadStore();
  const reviews = Object.values(pages).map(page=>({
    id:"review-"+page.key,owner:page.reviewOwner || null,source:{type:"review",id:page.key},
    file:page.kind==="url"?null:page.file,target:page.kind==="url"?page.url:page.file,
    createdAt:new Date(page.updatedAt || 0).toISOString(),reviewKey:page.key,
  }));
  const reviewByFile = new Map(reviews.filter(row => row.file).map(row => [identity(row.owner,row.file),row]));
  const attachedFiles = new Set(data.files.map(row => identity(row.owner,row.file)));
  const explicit = data.files.map(row => {
    const review = reviewByFile.get(identity(row.owner,row.file));
    return review ? {...row,reviewKey:review.reviewKey} : row;
  });
  return [...reviews.filter(row => !(data.deletedReviews || []).includes(row.id) && (!row.file || !attachedFiles.has(identity(row.owner,row.file)))),...explicit].map(row=>{
    const context=sourceContext(row.owner,row.source,pages,notes);
    const [kind,mediaType]=row.file?classify(row.file):["Pages","text/html"];
    const pref=data.preferences[row.id] || {};
    const title=context?.title || "Source no longer available";
    return {...row,name:row.file?path.basename(row.file):new URL(row.target).hostname+new URL(row.target).pathname,
      kind,mediaType,sourceTitle:title,sourceText:context?.text || "The original record is no longer available in this project.",
      pinned:!!pref.pinned,archived:!!pref.archived,comments:pref.comments || []};
  });
}
export function registeredArtifactRefs(owner, ids, { strict = true } = {}) {
  const files = load().files;
  return ids.flatMap(id => {
    const row = files.find(item => item.id === id && item.owner === owner);
    if (!row) {
      if (strict) throw new TypeError("Artifact is not registered in this project: " + id);
      return [];
    }
    const [kind, mediaType] = classify(row.file);
    let bytes = null;
    try { bytes = fs.statSync(row.file).size; } catch {}
    return [{ id, name: path.basename(row.file), kind, mediaType, bytes }];
  });
}
function publicRow(row) {
  const {file,...rest}=row;
  return {...rest,hasFile:!!file,canReview:!!row.reviewKey || ["text/html","text/markdown"].includes(row.mediaType)};
}
function compare(a,b) { return b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id); }
function list(url,all) {
  const scopes=url.searchParams.getAll("scope");
  const query=(url.searchParams.get("q")||"").trim().toLowerCase();
  const kind=url.searchParams.get("kind");
  const available=all.filter(row=>(url.searchParams.get("archived")==="1" || !row.archived)&&(!scopes.length||scopes.includes(row.owner))&&(!query||[row.id,row.source?.id,row.reviewKey,row.name,row.owner,row.sourceTitle].join(" ").toLowerCase().includes(query)));
  const filtered=available.filter(row=>(!kind||row.kind===kind)&&(url.searchParams.get("pinned")!=="1"||row.pinned)).sort(compare);
  const requestedLimit=Number(url.searchParams.get("limit") || 48);
  if(!Number.isInteger(requestedLimit)||requestedLimit<1) throw new TypeError("Invalid page size.");
  const limit=Math.min(100,requestedLimit);
  const cursor=url.searchParams.get("cursor");
  const offset=cursor?filtered.findIndex(row=>row.id===cursor)+1:0;
  const page=filtered.slice(offset,offset+limit);
  return {artifacts:page.map(publicRow),total:filtered.length,allCount:available.length,pinnedCount:available.filter(row=>row.pinned).length,
    owners:[...new Set(all.map(row=>row.owner).filter(Boolean))],nextCursor:offset+page.length<filtered.length?page.at(-1).id:null};
}
function register(body,data,pages) {
  const {owner,file,source={type:"project",id:owner}}=body;
  if(typeof owner!=="string"||!owner.trim()||owner.length>512||typeof file!=="string"||!path.isAbsolute(file)) throw new TypeError("Choose a project and an absolute file path.");
  if(!source||typeof source.id!=="string"||!sourceContext(owner,source,pages,new NotepadStore())) throw new TypeError("Source does not belong to the project.");
  const real=fs.realpathSync(file);
  if(!fs.statSync(real).isFile()) throw new TypeError("Artifact must be a file.");
  const id=identity(owner,source.type,source.id,real);
  if(!data.files.some(row=>row.id===id)){
    const review = Object.values(pages).find(page=>page.file===real&&(page.reviewOwner||null)===owner);
    if(review&&!data.files.some(row=>row.owner===owner&&row.file===real)) {
      const pref=data.preferences["review-"+review.key];
      if(pref){data.preferences[id]=pref;delete data.preferences["review-"+review.key];}
    }
    data.files.push({id,owner,source,file:real,target:real,createdAt:new Date().toISOString()});
    persist(data);
  }
  return rows(data,pages).find(row=>row.id===id);
}
function update(row,body,data) {
  const pref={...data.preferences[row.id]};
  for(const key of ["pinned","archived"]) if(Object.hasOwn(body,key)){
    if(typeof body[key]!=="boolean") throw new TypeError("Invalid artifact preference.");
    pref[key]=body[key];
  }
  if(Object.hasOwn(body,"comment")){
    if(typeof body.comment!=="string"||!body.comment.trim()||body.comment.length>4000||(pref.comments||[]).length>=100) throw new TypeError("Invalid comment or comment limit reached.");
    pref.comments=[...(pref.comments||[]),body.comment.trim()];
  }
  data.preferences[row.id]=pref;persist(data);
}
function deleteArtifact(row,data) {
  data.files=data.files.filter(item=>item.id!==row.id);
  delete data.preferences[row.id];
  if(row.reviewKey){
    const id="review-"+row.reviewKey;
    data.deletedReviews=[...new Set([...(data.deletedReviews || []),id])];
    delete data.preferences[id];
  }
  persist(data);
}
function readFile(row,max) {
  if(!row.file) throw new TypeError("This is a live page; open its native editor.");
  if(fs.realpathSync(row.file)!==row.file) throw new TypeError("Artifact path changed; register the replacement explicitly.");
  const fd=fs.openSync(row.file,fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW||0) | (fs.constants.O_NONBLOCK||0));
  try {
    const stat=fs.fstatSync(fd);
    if(!stat.isFile()||stat.size>max) throw new RangeError("Artifact exceeds the preview/download size limit.");
    const buffer=Buffer.alloc(stat.size);
    let count=0;
    while(count<buffer.length){const read=fs.readSync(fd,buffer,count,buffer.length-count,count);if(!read)break;count+=read;}
    return buffer.subarray(0,count);
  } finally {fs.closeSync(fd)}
}
function previewHtml(row) {
  const raw=readFile(row,MAX_PREVIEW_TEXT).toString("utf8");
  const html=row.mediaType==="text/markdown"?renderMarkdownPage(raw,row.name):raw;
  return sanitizeHtml(html,{allowedTags:[...sanitizeHtml.defaults.allowedTags,"img","style","main","section","article","header","footer","button"],allowedAttributes:{'*':['class','id','style','title'],img:['src','alt','width','height']},allowedSchemes:['data'],allowedSchemesByTag:{img:['data']},allowProtocolRelative:false,allowVulnerableTags:true,disallowedTagsMode:"discard",nonTextTags:["title","script","textarea","option","noscript","iframe","object","embed"]});
}
export async function handleArtifacts({req,res,url,json,readBody,pages,humanToken}) {
  if(url.pathname!==api&&!url.pathname.startsWith(api+"/")) return false;
  try{
    const body = ["POST","PATCH"].includes(req.method) ? await readBody(req) : null;
    const data=load(),all=rows(data,pages);
    if(url.pathname===api&&req.method==="GET") json(res,200,list(url,all));
    else if(url.pathname===api&&req.method==="POST") json(res,201,{artifact:publicRow(register(body,data,pages))});
    else {
      const match=url.pathname.match(/^\/api\/notepad\/artifacts\/([\w-]+)(?:\/(content|preview|siblings))?$/);
      const row=match&&all.find(item=>item.id===match[1]);
      if(!row) json(res,404,{error:"Unknown artifact."});
      else if(req.method==="DELETE"&&!match[2]) {
        if(!humanToken||req.headers["x-human-review-decision"]!==humanToken) json(res,403,{error:"Human review credential required."});
        else {deleteArtifact(row,data);json(res,200,{deleted:row.id});}
      }
      else if(req.method==="GET"&&!match[2]) json(res,200,{artifact:publicRow(row)});
      else if(req.method==="PATCH"&&!match[2]) {update(row,body,data);json(res,200,{artifact:publicRow(rows(data,pages).find(item=>item.id===row.id))});}
      else if(req.method==="GET"&&match[2]==="siblings") json(res,200,{artifacts:all.filter(item=>item.owner===row.owner&&item.source.type===row.source.type&&item.source.id===row.source.id).sort(compare).map(publicRow)});
      else if(req.method==="GET"&&match[2]==="preview"&&["text/html","text/markdown"].includes(row.mediaType)) json(res,200,{html:previewHtml(row)});
      else if(req.method==="GET"&&match[2]==="content") {
        const bytes=readFile(row,url.searchParams.get("thumbnail")==="1"?4*1024*1024:MAX_BYTES);
        res.writeHead(200,{"content-type":"application/octet-stream","content-disposition":"attachment","x-content-type-options":"nosniff","cache-control":"no-store","content-length":bytes.length});
        res.end(bytes);
      } else json(res,404,{error:"Unknown artifact action."});
    }
  }catch(error){
    if(error instanceof TypeError||error instanceof RangeError||["ENOENT","ELOOP","EACCES"].includes(error.code)){
      json(res,req.method==="POST"||req.method==="PATCH"||url.pathname===api?400:409,{error:error.message});
    }else throw error;
  }
  return true;
}
