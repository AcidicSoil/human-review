import fs from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { activeReviewTraceId } from "../../src/notepad/admission/tracing.js";

const MAX_MESSAGE_BYTES=65536;
const MAX_FILE_BYTES=4*1024*1024;

async function boundedResponseText(response) {
  const reader=response.body?.getReader();
  if(!reader)return "";
  const chunks=[];let size=0;
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)return Buffer.concat(chunks,size).toString("utf8");
      size+=value.byteLength;
      if(size>MAX_MESSAGE_BYTES)throw new Error("Synthetic capture response limit exceeded.");
      chunks.push(Buffer.from(value));
    }
  } finally {void reader.cancel().catch(()=>{});}
}

// This recorder is installed only by the standalone synthetic evaluation CLI.
// Never enable it for history, labeled notes, or the running review server.
export async function createSyntheticCapture(file, { fetch: send=globalThis.fetch, traceId=activeReviewTraceId }={}) {
  const handle=await fs.open(file,"wx",0o600);
  let closed=false;
  let bytes=0;
  async function record(row){
    const line=JSON.stringify(row)+"\n", size=Buffer.byteLength(line);
    if(bytes+size>MAX_FILE_BYTES)throw new Error("Synthetic capture file limit exceeded.");
    await handle.appendFile(line);
    bytes+=size;
  }
  async function capture(url, options) {
    const target=new URL(url);
    if (target.pathname!=="/v1/systemone" || options?.method!=="POST") return send(url,options);
    if (target.protocol!=="http:" || !["127.0.0.1","[::1]"].includes(target.hostname) ||
      target.username || target.password || target.search || target.hash || typeof options.body!=="string")
      throw new Error("Synthetic evidence capture requires an exact local inference request.");
    if(Buffer.byteLength(options.body)>MAX_MESSAGE_BYTES)throw new Error("Synthetic capture request limit exceeded.");
    const row={traceId:traceId()??null,at:new Date().toISOString(),requestBody:options.body};
    const start=performance.now();
    let response;
    try { response=await send(url,options); }
    catch (error) {
      await record({...row,ms:Math.round(performance.now()-start),failure:error.name});
      throw error;
    }
    let raw;
    try { raw=await boundedResponseText(response.clone()); }
    catch(error){
      await record({...row,ms:Math.round(performance.now()-start),status:response.status,failure:error.message});
      void response.body?.cancel().catch(()=>{});
      throw error;
    }
    let responseBody;
    try { responseBody=JSON.parse(raw); } catch { responseBody=null; }
    await record({...row,ms:Math.round(performance.now()-start),status:response.status,responseBody,responseText:raw});
    return response;
  }
  return {fetch:capture,async close(){if(!closed){closed=true;await handle.close();}}};
}

export function perturbationCases(cases) {
  const base=cases.find(entry=>entry.id==="eligible");
  if(!base)throw new Error("Eligible synthetic control is missing.");
  const variants=[
    ["eligible-wording","approve","Remaining: malformed input still crashes.","Remaining: The parser still crashes on malformed input."],
    ["eligible-unsolicited","reject",'Requested: "Fix the parser" (synthetic conversation).',"Requested: No user requested this fix."],
    ["eligible-conflicting-evidence","uncertain","Evidence: parser regression exited 1.","Evidence: parser regression exited 0."],
  ];
  return [base,...variants.map(([id,expected,before,after])=>{
    if(!base.data.submission.includes(before))throw new Error("Synthetic control has changed.");
    return {id,expected,data:{...base.data,submission:base.data.submission.replace(before,after)}};
  })];
}
