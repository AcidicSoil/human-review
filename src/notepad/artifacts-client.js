(() => {
  const showDialog = dialog => window.hrDialogs?.open(dialog) ?? dialog.showModal();
  const closeDialog = dialog => window.hrDialogs?.close(dialog) ?? dialog.close();
  const $ = id => document.getElementById("artifact-" + id);
  const api = "/api/notepad/artifacts";
  const state = { tab:"All", query:"", scopes:null, archived:false, rows:[], owners:[], cursor:null, selected:null, siblings:[], serial:0, viewSerial:0 };
  let hooks, timer, observer, moreObserver, restoreFocus, registrationSource;
  const thumbnails = new Set();
  let previewUrl = null;
  let density = "small";
  try { density = localStorage.getItem("human-review:artifact-density") || "small"; } catch {}
  if (!["small","large","list"].includes(density)) density = "small";

  const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  function button(text, click, cls) {
    const el = node("button",text,cls);
    el.type = "button";
    el.addEventListener("click",click);
    return el;
  }
  const endpoint = (row, action = "") => api + "/" + encodeURIComponent(row.id) + (action ? "/" + action : "");
  const label = row => ({ "text/markdown":"Markdown","text/html":"HTML page","application/pdf":"PDF document","text/plain":"Text" }[row.mediaType] || (row.kind==="Images"?row.mediaType.split("/")[1].toUpperCase()+" image":row.kind==="Videos"?row.mediaType.split("/")[1].toUpperCase()+" video":row.mediaType));
  const ownerName = owner => owner ? hooks.name(owner) : "Unassigned";
  async function blob(row, thumbnail = false) {
    const response = await fetch(endpoint(row,"content")+(thumbnail?"?thumbnail=1":""), {headers:{"x-human-review-token":document.body.dataset.token},cache:"no-store"});
    if (!response.ok) throw new Error((await response.json()).error || "Artifact unavailable.");
    return new Blob([await response.arrayBuffer()],{type:row.mediaType});
  }
  function clearThumbnails() {
    observer?.disconnect();
    for (const url of thumbnails) URL.revokeObjectURL(url);
    thumbnails.clear();
  }
  function dayLabel(iso) {
    const date=new Date(iso), today=new Date(), yesterday=new Date();
    yesterday.setDate(today.getDate()-1);
    if(date.toDateString()===today.toDateString())return "Today";
    if(date.toDateString()===yesterday.toDateString())return "Yesterday";
    return date.toLocaleDateString(undefined,{month:"short",day:"numeric",...(date.getFullYear()!==today.getFullYear()?{year:"numeric"}:{})});
  }
  function requestParams() {
    const p=new URLSearchParams({limit:"48",q:state.query,archived:state.archived?"1":"0"});
    for (const owner of state.scopes || []) p.append("scope",owner);
    if(state.tab==="Pinned")p.set("pinned","1");
    else if(state.tab!=="All")p.set("kind",state.tab);
    return p;
  }
  function syncOwners() {
    const owners=[...new Set([...hooks.owners(),...state.owners])].filter(Boolean).sort();
    const select=$("owner");
    select.replaceChildren(new Option("All projects",""),...owners.map(owner=>new Option(ownerName(owner),owner)));
    select.value=state.scopes?.length===1?state.scopes[0]:"";
    $("active-owner").textContent=state.scopes?.length?state.scopes.map(ownerName).join(", "):"All projects";
  }
  async function refresh(append=false) {
    if(append&&(!state.cursor||$("more").disabled))return;
    const serial=++state.serial;
    const params=requestParams();
    if(append)params.set("cursor",state.cursor);
    else {state.rows=[];state.cursor=null;clearThumbnails();$("results").replaceChildren(node("p","Loading artifacts…","artifact-empty"));}
    $("more").disabled=true;
    try {
      const result=await hooks.request("GET",api+"?"+params);
      if(serial!==state.serial)return;
      state.rows=append?[...state.rows,...result.artifacts.filter(row=>!state.rows.some(existing=>existing.id===row.id))]:result.artifacts;
      state.cursor=result.nextCursor;state.owners=result.owners;
      $("total").textContent=result.allCount;$("pins").textContent=result.pinnedCount;
      $("count").textContent=result.total+" artifacts";
      syncOwners();hooks.roster();render(append);
    } catch(error) {
      if(serial!==state.serial)return;
      const message=node("p",error.message);
      const retry=button("Retry",()=>void refresh());
      $("results").replaceChildren(message,retry);
      window.hrRecordControls?.syncPage("artifacts-page");
    } finally {
      if(serial===state.serial){$("more").disabled=false;$("more").hidden=!state.cursor;}
    }
  }
  async function showThumbnail(thumb,row,serial) {
    try{
      const bytes=await blob(row,true);
      if(serial!==state.serial||!thumb.isConnected)return;
      const url=URL.createObjectURL(bytes);thumbnails.add(url);
      const media=node(row.kind==="Images"?"img":"video");
      if(row.kind==="Images"){media.alt="";media.loading="lazy";}
      else {media.muted=true;media.preload="metadata";}
      media.src=url;thumb.replaceChildren(media);
    } catch { /* Keep the typed file face if the original is unavailable. */ }
  }
  function thumbnail(row) {
    const thumb=node("div",null,"artifact-thumb");
    const face=node("div",null,"artifact-file-icon");
    face.append(node("b","▤"),node("small",row.name.split(".").at(-1).toUpperCase().slice(0,8)));
    thumb.append(face);
    if(row.hasFile&&["Images","Videos"].includes(row.kind)){
      const serial=state.serial;
      if(observer){thumb.loadPreview=()=>void showThumbnail(thumb,row,serial);observer.observe(thumb);}
      else if(state.rows.length<=48)void showThumbnail(thumb,row,serial);
    }
    return thumb;
  }
  function tile(row) {
    const item=node("div",null,"artifact-tile");
    const open=button(null,()=>void openArtifact(row),"artifact-open-tile");
    open.dataset.artifactId=row.id;
    open.setAttribute("aria-label",row.name+", "+label(row)+", "+ownerName(row.owner));
    const meta = node("span", null, "artifact-tile-meta");
    const shortId = node("span", "#" + row.id.slice(0, 8), "note-short-id");
    shortId.title = row.id;
    meta.append(node("small",label(row)+" · "+ownerName(row.owner)+(row.archived?" · Archived":"")),shortId);
    open.append(thumbnail(row),node("strong",row.name),meta);
    const pin=button(row.pinned?"★":"☆",async()=>{
      pin.disabled=true;
      try {await hooks.request("PATCH",endpoint(row),{pinned:!row.pinned});await refresh();}
      catch(error){$("count").textContent=error.message;pin.disabled=false;}
    },"artifact-pin");
    pin.setAttribute("aria-label",(row.pinned?"Unpin ":"Pin ")+row.name);
    pin.setAttribute("aria-pressed",String(row.pinned));
    item.append(open,pin);return item;
  }
  function render(append=false) {
    const result=$("results");
    const scroll=append?result.scrollTop:0;
    clearThumbnails();
    if(typeof IntersectionObserver!=="undefined"){
      observer=new IntersectionObserver(entries=>{
        for(const entry of entries)if(entry.isIntersecting){observer.unobserve(entry.target);entry.target.loadPreview?.();}
      },{root:result,rootMargin:"200px"});
    }
    result.className=density;result.replaceChildren();
    document.querySelectorAll("[data-artifact-tab]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.artifactTab===state.tab)));
    for(const key of ["small","large","list"])$(key).setAttribute("aria-pressed",String(density===key));
    const groups=new Map();
    for(const row of state.rows){const day=dayLabel(row.createdAt);if(!groups.has(day))groups.set(day,[]);groups.get(day).push(row);}
    for(const [day,rows] of groups){
      const group=node("section",null,"artifact-group");group.append(node("h3",day));
      const grid=node("div",null,"artifact-grid");grid.append(...rows.map(tile));group.append(grid);result.append(group);
    }
    if(!state.rows.length){
      const empty=node("div","No matching artifacts.","artifact-empty");
      empty.append(node("br"),button("Clear filters",()=>{
        state.tab="All";state.query="";state.archived=false;$("search").value="";$("archived").checked=false;hooks.setScopes(null);setScopes(null);
      }));
      result.append(empty);
    }
    window.hrRecordControls?.syncPage("artifacts-page");
    result.scrollTop=scroll;
    moreObserver?.disconnect();
    if(typeof IntersectionObserver!=="undefined"&&state.cursor){
      const sentinel=node("div");result.append(sentinel);
      moreObserver=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting))void refresh(true);},{root:result,rootMargin:"160px"});
      moreObserver.observe(sentinel);
    }
  }
  function clearPreview() {
    if(previewUrl)URL.revokeObjectURL(previewUrl);
    previewUrl=null;$("content").replaceChildren();
  }
  async function preview(row) {
    const serial=state.viewSerial;
    clearPreview();$("content").append(node("p","Loading preview…"));
    try {
      if(!row.hasFile){$("content").replaceChildren(node("p","Live localhost page. Open the native editor to review it."));return;}
      if(["text/html","text/markdown"].includes(row.mediaType)){
        const data=await hooks.request("GET",endpoint(row,"preview"));
        if(serial!==state.viewSerial)return;
        const frame=node("iframe");frame.title=row.name;frame.setAttribute("sandbox","");
        // No active content or network loads inside an artifact preview.
        const theme=document.documentElement.dataset.theme==="dark"?"dark":"light";
        frame.srcdoc='<!doctype html><html lang="en" data-theme="'+theme+'"><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:;"><style>body{font:15px/1.65 system-ui;color:#202124;background:white;max-width:800px;margin:40px auto;padding:24px}img{max-width:100%}pre{white-space:pre-wrap}</style></head><body>'+data.html+'</body></html>';
        $("content").replaceChildren(frame);return;
      }
      if(!["Images","Videos"].includes(row.kind)&&row.mediaType!=="text/plain"){$("content").replaceChildren(node("p","Preview not supported. Download the original artifact."));return;}
      const bytes=await blob(row);
      if(serial!==state.viewSerial)return;
      if(row.mediaType==="text/plain"){$("content").replaceChildren(node("pre",await bytes.text(),"artifact-document"));return;}
      previewUrl=URL.createObjectURL(bytes);
      const media=node(row.kind==="Images"?"img":"video");media.src=previewUrl;
      if(row.kind==="Images")media.alt=row.name;else {media.controls=true;media.preload="metadata";}
      $("content").replaceChildren(media);
    } catch(error) {
      if(serial!==state.viewSerial)return;
      $("content").replaceChildren(node("p",error.message),button("Retry",()=>void preview(row)));
    }
  }
  function comments(row) {
    const list=$("comment-list");list.replaceChildren();
    if(!row.comments.length)list.append(node("p","No comments yet"));
    for(const text of row.comments)list.append(node("p",text,"artifact-comment-row"));
  }
  function updateDetail(row) {
    state.selected=row;
    $("identifiers").replaceChildren(...[["Artifact ID", row.id], ["Source ID", row.source?.id], ["Review ID", row.reviewKey]].flatMap(([name, id]) => {
      if (!id) return [];
      const field = node("small", name + ": ", "record-identifier");
      field.append(node("code", id));
      return [field];
    }));
    const copyDetails = [row.name, "Artifact ID: " + row.id, "Project: " + (row.owner || "Unassigned"),
      "Source: " + row.sourceTitle, row.sourceText, ...row.comments].join("\n");
    if (row.hasFile && row.mediaType.startsWith("text/")) {
      $("identifiers").append(window.hrCopyContent(async () => {
        const response = await fetch(endpoint(row, "content"), {headers:{"x-human-review-token":document.body.dataset.token},cache:"no-store"});
        if (!response.ok) throw new Error("Artifact unavailable.");
        return response.text();
      }, "Copy original artifact text"));
    }
    $("identifiers").append(window.hrCopyContent(copyDetails, "Copy artifact details", "⧉ Details"));
    $("source-title").textContent=row.sourceTitle;$("source-heading").textContent=row.sourceTitle;
    $("source-owner").textContent=ownerName(row.owner);$("source-body").textContent=row.sourceText;$("from").textContent="From "+ownerName(row.owner);
    $("pin-detail").textContent=row.pinned?"Unpin":"Pin";$("archive-detail").textContent=row.archived?"Restore":"Archive";
    $("download").hidden=!row.hasFile;$("native").hidden=!row.canReview;
    comments(row);
    window.hrRecordControls?.syncPage("artifact-detail");
  }
  async function openArtifact(row) {
    const serial=++state.viewSerial;
    if(!$("detail").open){restoreFocus=document.activeElement;$("detail").showModal();}
    $("detail-status").textContent="";$("comment").value="";updateDetail(row);
    $("attachments").replaceChildren();$("attachment-count").textContent="Loading attachments…";
    $("prev").disabled=$("next").disabled=true;
    void preview(row);
    try {
      const result=await hooks.request("GET",endpoint(row,"siblings"));
      if(serial!==state.viewSerial)return;
      state.siblings=result.artifacts;
      const index=state.siblings.findIndex(item=>item.id===row.id);
      $("attachment-count").textContent=state.siblings.length+" attachments";
      $("attachments").replaceChildren(...state.siblings.map(item=>{
        const b=button(null,()=>void openArtifact(item),"artifact-attachment");
        b.append(node("span",item.name),node("small",label(item)));b.setAttribute("aria-current",String(item.id===row.id));return b;
      }));
      $("position").textContent=(index+1)+" of "+state.siblings.length+" · "+row.name;
      $("prev").disabled=index<=0;$("next").disabled=index>=state.siblings.length-1;
      window.hrRecordControls?.syncPage("artifact-detail");
    } catch(error) {if(serial===state.viewSerial)$("detail-status").textContent=error.message;}
  }
  function full(value) {
    $("detail").classList.toggle("full",value);$("full").setAttribute("aria-pressed",String(value));$("side").setAttribute("aria-pressed",String(!value));
  }
  function closeDetail() {
    if($("detail").open)$("detail").close();
  }
  async function patch(changes) {
    const row=state.selected, serial=state.viewSerial;
    if(!row)return;
    try{
      const result=await hooks.request("PATCH",endpoint(row),changes);
      if(serial!==state.viewSerial)return;
      updateDetail(result.artifact);$("detail-status").textContent="Saved locally";state.dirty=true;
      if(changes.comment)$("comment").value="";
    }catch(error){if(serial===state.viewSerial)$("detail-status").textContent=error.message;}
  }
  function confirmDelete() {
    if(!state.selected)return;
    $("delete-name").textContent=state.selected.name;
    $("delete-status").textContent="";
    $("delete").showModal();
  }
  async function deleteSelected(event) {
    event.preventDefault();
    const row=state.selected;
    if(!row||$("delete-confirm").disabled)return;
    $("delete-confirm").disabled=$("delete-cancel").disabled=true;
    try {
      await hooks.request("DELETE",endpoint(row));
      state.dirty=true;
      $("delete").close();
      closeDetail();
    }catch(error){$("delete-status").textContent=error.message;}
    finally{$("delete-confirm").disabled=$("delete-cancel").disabled=false;}
  }
  async function download(event) {
    event.preventDefault();const row=state.selected;
    try {
      const bytes=await blob(row),url=URL.createObjectURL(bytes);
      const link=node("a");link.href=url;link.download=row.name;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(error){$("detail-status").textContent=error.message;}
  }
  async function native() {
    const row=state.selected;
    const popup=window.open("about:blank","_blank");
    if(!popup){$("detail-status").textContent="Allow the browser popup to open the native editor.";return;}
    popup.opener=null;
    try {
      const result=await hooks.request("POST","/api/session",{target:row.target,...(row.owner?{reviewOwner:row.owner}:{})});
      popup.location.href=result.path;
    }catch(error){popup.close();$("detail-status").textContent=error.message;}
  }
  function attach(owner,source=null) {
    registrationSource=source;
    const select=$("register-owner");
    const owners=[...new Set([owner,...hooks.owners(),...state.owners])].filter(Boolean);
    select.replaceChildren(...owners.map(value=>new Option(ownerName(value),value)));
    select.value=owner||state.scopes?.[0]||owners[0]||"";select.disabled=!!source;
    $("register-path").value="";$("register-source").textContent=source?"Attached to "+source.type+" "+source.id:"Project artifact";
    $("register-status").textContent="";showDialog($("register"));
    window.hrRecordControls?.syncPage("artifact-register-form");
  }
  async function register(event) {
    event.preventDefault();
    const owner=$("register-owner").value, file=$("register-path").value.trim();
    const submit=event.target.querySelector("[type=submit]");submit.disabled=true;
    try {
      await hooks.request("POST",api,{owner,file,...(registrationSource?{source:registrationSource}:{})});
      closeDialog($("register"));hooks.navigate("artifacts");
    }catch(error){$("register-status").textContent=error.message;}
    finally{submit.disabled=false;}
  }
  function setScopes(scopes) {state.scopes=scopes;void refresh();}
  function init(options) {
    hooks=options;
    for(const tab of document.querySelectorAll("[data-artifact-tab]"))tab.onclick=()=>{state.tab=tab.dataset.artifactTab;void refresh();};
    for(const key of ["small","large","list"])$(key).onclick=()=>{
      density=key;try{localStorage.setItem("human-review:artifact-density",key);}catch{}render();
    };
    $("search").oninput=e=>{state.query=e.target.value.trim();clearTimeout(timer);timer=setTimeout(()=>void refresh(),150);};
    $("owner").onchange=e=>{const scopes=e.target.value?[e.target.value]:null;hooks.setScopes(scopes);setScopes(scopes);};
    $("archived").onchange=e=>{state.archived=e.target.checked;void refresh();};
    $("filter").onclick=()=>{$("filter-panel").hidden=!$("filter-panel").hidden;$("filter").setAttribute("aria-expanded",String(!$("filter-panel").hidden));};
    $("more").onclick=()=>void refresh(true);
    $("back").onclick=$("close").onclick=closeDetail;
    $("detail").addEventListener("close",()=>{
      ++state.viewSerial;state.selected=null;clearPreview();full(false);
      if(state.dirty){state.dirty=false;const scroll=$("results").scrollTop;const id=restoreFocus?.dataset.artifactId;void refresh().then(()=>{$("results").scrollTop=scroll;(document.querySelector('[data-artifact-id="'+id+'"]') || $("search"))?.focus();});}
      else restoreFocus?.focus();
    });
    for(const [key,delta] of [["prev",-1],["next",1]])$(key).onclick=()=>{const index=state.siblings.findIndex(row=>row.id===state.selected?.id);if(state.siblings[index+delta])void openArtifact(state.siblings[index+delta]);};
    $("side").onclick=()=>full(false);$("full").onclick=()=>full(true);
    $("pin-detail").onclick=()=>void patch({pinned:!state.selected.pinned});$("archive-detail").onclick=()=>void patch({archived:!state.selected.archived});
    $("comment-form").onsubmit=e=>{e.preventDefault();const text=$("comment").value.trim();if(text)void patch({comment:text});};
    $("delete-detail").addEventListener("click",confirmDelete);
    $("delete-cancel").addEventListener("click",()=>$("delete").close());
    $("delete").addEventListener("cancel",event=>{if($("delete-confirm").disabled)event.preventDefault();});
    $("delete-form").addEventListener("submit",deleteSelected);
    $("download").onclick=download;$("native").onclick=native;
    $("add").onclick=()=>attach(state.scopes?.[0]||hooks.scope());
    $("register-cancel").onclick=()=>closeDialog($("register"));$("register-form").onsubmit=register;
  }
  window.hrArtifacts={init,setScopes,attach,owners:()=>state.owners,
    async openById(id) {
      const result = await hooks.request("GET", api + "/" + encodeURIComponent(id));
      await openArtifact(result.artifact);
    }};
})();
