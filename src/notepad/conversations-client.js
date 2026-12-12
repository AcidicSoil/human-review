(() => {
  const $ = id => document.getElementById("conversation-" + id);
  const page = document.getElementById("conversations-page");
  if (!page) return;
  const api = "/api/notepad/conversations";
  let threads = [], selected = null, loading = null, detailSignature, listSignature, roster, onSelect, onShortcut, agentSignature, reading = false;
  let inboxFilters = null;
  const newInView = new Set();
  const drafts = new Map(), replyDrafts = new Map(), thumbnailUrls = new Set(), operations = new Map();
  const openGroups = new Map();
  const name = scope => scope.split(/[\\/]/).filter(Boolean).at(-1) || scope;
  const time = value => new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const identifier = (label, id) => {
    const field = el("small", label + ": ", "record-identifier");
    field.append(el("code", id));
    return field;
  };
  const button = (text, click, cls = "status") => {
    const node = el("button", text, cls);
    node.type = "button";
    node.onclick = click;
    return node;
  };
  async function request(url, body) {
    const res = await fetch(url, { method: body ? "POST" : "GET", cache: "no-store",
      headers: { "x-human-review-token": document.body.dataset.token, "x-human-review-decision": document.body.dataset.decisionToken,
        ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || "Inbox request failed");
    return result;
  }
  const thread = () => threads.find(t => t.id === selected);
  const questionKey = (messageId, questionId) => messageId + "/" + questionId;
  const clearThumbnails = () => { for (const url of thumbnailUrls) URL.revokeObjectURL(url); thumbnailUrls.clear(); };
  async function thumbnail(image, artifact) {
    try {
      const res = await fetch("/api/notepad/artifacts/" + encodeURIComponent(artifact.id) + "/content?thumbnail=1", { headers: { "x-human-review-token": document.body.dataset.token } });
      if (!res.ok) throw new Error("Preview unavailable");
      const bytes = await res.arrayBuffer();
      if (!image.isConnected) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: artifact.mediaType }));
      thumbnailUrls.add(url); image.src = url;
    } catch { image.replaceWith(el("span", "Preview unavailable", "hint")); }
  }
  async function openArtifact(id) {
    try {
      if (!window.hrArtifacts?.openById) throw new Error("Artifact viewer unavailable");
      await window.hrArtifacts.openById(id);
    } catch (error) { $("status").textContent = error.message; }
  }
  function updateOptions(select, values, all) {
    const value = select.value;
    const signature = JSON.stringify(values);
    if (select.dataset.signature === signature) return;
    select.dataset.signature = signature;
    select.replaceChildren(new Option(all, ""), ...values.map(v => new Option(v.label, v.id)));
    if (value && !values.some(v => v.id === value) && select === $("project")) select.append(new Option(name(value), value));
    if ([...select.options].some(option=>option.value===value)) select.value = value;
  }
  function renderList() {
    const projects = [...new Set(threads.map(t => t.scope))].sort();
    updateOptions($("project"), projects.map(scope => ({ id: scope, label: name(scope) })), "All projects");
    updateOptions($("agent"), [...new Set(threads.map(t => t.agent))].sort().map(agent => ({ id: agent, label: agent })), "All agents");
    const q = (inboxFilters?.query ?? $("search").value).toLowerCase().trim();
    const rows = threads.filter(t => (!inboxFilters?.scopes || inboxFilters.scopes.has(t.scope)) && (!inboxFilters || inboxFilters.status === "all" || (inboxFilters.status === "pending" ? t.group !== "quiet" : inboxFilters.status === "done" ? t.group === "quiet" : false)) && (!$("project").value || t.scope === $("project").value) && (!$("agent").value || t.agent === $("agent").value) &&
      (!q || [t.id,t.title,t.agent,t.scope,...t.messages.flatMap(m=>[m.id,m.message.requestId,m.message.text,...m.message.questions.map(question=>question.id)]),...t.openQuestions.map(q=>q.prompt)].join(" ").toLowerCase().includes(q)));
    renderAgentShortcuts();
    window.hrSettingsControls?.sync();
    const signature = JSON.stringify([selected, q, rows.map(t => [t.id,t.group,t.updatedAt,t.unread,t.openQuestions,t.title,t.agent,t.scope])]);
    if (selected && !rows.some(row => row.id === selected)) { close(); return; }
    if (signature === listSignature) return;
    listSignature = signature;
    const list = $("list");
    list.replaceChildren();
    for (const [group, title] of [["waiting","Waiting on you"],["new","New since you looked"],["quiet","Quiet"]]) {
      const matches = rows.filter(t => t.group === group);
      if (!matches.length) continue;
      const details = el("details", null, "conversation-group");
      const expansionKey = JSON.stringify([group, Boolean(q)]);
      const initialOpen = openGroups.get(expansionKey) ?? Boolean(q);
      details.open = initialOpen;
      details.ontoggle = () => {
        if (details.isConnected) openGroups.set(expansionKey, details.open);
      };
      const summary = el("summary");
      summary.append(el("span", title, "conversation-group-label"), el("span", String(matches.length), "conversation-group-count"));
      details.append(summary);
      for (const row of matches) {
        const item = button(null, () => selectThread(row.id), "conversation-row");
        item.setAttribute("aria-current", row.id === selected ? "true" : "false");
        item.dataset.group = group;
        const identity = el("span", null, "conversation-row-identity");
        const project = el("strong", name(row.scope), "conversation-project");
        project.title = row.scope;
        identity.append(project, el("span", row.agent, "conversation-agent"));
        const content = el("span", null, "conversation-row-content");
        const subject = el("strong", row.title, "conversation-subject");
        subject.title = row.title;
        const excerpt = el("span", row.openQuestions[0]?.prompt || row.messages.at(-1).message.text.split("\n")[0], "conversation-excerpt");
        content.append(subject, excerpt);
        const end = el("span", null, "conversation-row-end");
        const updated = el("time", time(row.updatedAt));
        updated.dateTime = row.updatedAt;
        updated.title = new Date(row.updatedAt).toLocaleString();
        const shortId = el("span", "#" + row.id.slice(0, 8), "note-short-id");
        shortId.title = row.id;
        end.append(updated, shortId);
        if (row.openQuestions.length) end.append(el("small", row.openQuestions.length + " open question" + (row.openQuestions.length === 1 ? "" : "s"), "conversation-waiting"));
        else if (row.unread) end.append(el("small", row.unread + " new", "conversation-waiting"));
        item.append(identity, content, end);
        details.append(item);
      }
      list.append(details);
    }
    if (!rows.length) list.append(el("p", "No matching conversations.", "empty"));
    window.hrRecordControls?.syncPage("conversations-page");
  }
  function renderAgentShortcuts() {
    const panel = $("agents"), list = $("agent-shortcuts");
    panel.hidden = page.hidden || !threads.length;
    const recent = threads.slice(0, 8);
    const signature = JSON.stringify([selected,recent.map(t=>[t.id,t.title,t.agent,t.group])]);
    if (agentSignature === signature) return;
    agentSignature = signature;
    list.replaceChildren(...recent.map(t => {
      const shortcut = button(null, () => {
        $("project").value = ""; $("agent").value = ""; $("search").value = "";
        onShortcut?.(); selectThread(t.id); roster?.();
      }, "workspace-link conversation-agent-shortcut");
      shortcut.append(el("span", "◉"),el("span", t.title, "project-name"));
      shortcut.title = t.agent + " · " + t.title;
      if (t.id === selected) shortcut.setAttribute("aria-current", "page");
      return shortcut;
    }));
  }
  async function act(body) {
    const id = selected;
    if (!id) return false;
    const key = id + ":" + JSON.stringify(body);
    let operationId = operations.get(key);
    if (!operationId) { operationId = crypto.randomUUID(); operations.set(key, operationId); }
    try {
      await request(api + "/" + id + "/action", { ...body, operationId });
      operations.delete(key);
      $("status").textContent = body.action === "reask" ? "Re-ask sent to the project agent." : "Sent to the project agent.";
      await refresh();
      return true;
    } catch (error) { $("status").textContent = error.message; return false; }
  }
  function attachment(artifact, id) {
    const control = button(null, () => openArtifact(id), "conversation-attachment");
    control.append(el("span", "▧", "conversation-file-icon"), el("strong", artifact?.name || "Unavailable artifact"));
    if (artifact) control.append(el("small", artifact.kind + (artifact.bytes == null ? "" : " · " + (artifact.bytes / 1024).toFixed(1) + " KB")));
    else control.disabled = true;
    return control;
  }
  function questionCopyText(q) {
    return [q.prompt, q.description, ...q.options.map(option =>
      "- " + option.label + (option.description ? ": " + option.description : ""))].filter(Boolean).join("\n");
  }

  function messageCopyText(message) {
    return [message.text, ...message.questions.map(questionCopyText)].join("\n\n");
  }

  function eventCopyText(message, event) {
    const q = message.questions.find(q => q.id === event.questionId);
    return [event.action === "reask" ? "Requested a new question" : event.action === "reply" ? "Reply" : event.action === "skip" ? "Skipped: " + q?.prompt : "Answered: " + q?.prompt,
      event.choices.map(id => q?.options.find(o => o.id === id)?.label).filter(Boolean).join(", "), event.note].filter(Boolean).join("\n");
  }

  function questionCard(t, m, q, index) {
    const key = questionKey(m.id, q.id);
    const open = t.openQuestions.some(row => row.messageId === m.id && row.questionId === q.id);
    const event = (m.events || []).find(e => e.questionId === q.id && ["answer","skip"].includes(e.action));
    const draft = drafts.get(key) || { choices: [], note: "", noteOpen: q.kind === "text" };
    drafts.set(key, draft);
    const card = el("form", null, "conversation-question");
    card.id = "question-" + m.id + "-" + q.id;
    card.tabIndex = -1;
    const heading = el("div", null, "conversation-question-meta");
    heading.append(el("small", "Question " + (index+1) + " of " + m.message.questions.length), el("small", open ? "Open" : event?.action === "answer" ? "Answered" : event?.action === "skip" ? "Skipped" : "Replaced", "conversation-question-state"));
    card.append(heading, identifier("Question ID", q.id), window.hrCopyContent(questionCopyText(q), "Copy question and options"));
    const fields = el("fieldset");
    fields.append(el("legend", q.prompt));
    if (q.replaces) {
      const original = t.messages.find(item=>item.id===q.replaces.messageId)?.message.questions.find(item=>item.id===q.replaces.questionId);
      fields.append(button("↳ Replaces " + (original?.prompt || "earlier question"), () => jump(q.replaces.messageId,q.replaces.questionId), "conversation-replacement"));
    }
    if (q.description) fields.append(el("p", q.description, "conversation-description"));
    const options = el("div", null, "conversation-options");
    for (const o of q.options) {
      const option = el("div", null, "conversation-option");
      const artifact = t.artifacts.find(a => a.id === o.artifactId);
      if (artifact?.kind === "Images") {
        const image = el("img"); image.alt = o.label + " preview"; image.loading = "lazy";
        const preview = button(null, () => openArtifact(artifact.id), "conversation-image-preview");
        preview.setAttribute("aria-label", "Enlarge " + o.label + " preview"); preview.append(image, el("span","⌕","conversation-zoom")); option.append(preview);
        void thumbnail(image, artifact);
      } else if (artifact) option.append(attachment(artifact, artifact.id));
      const label = el("label", null, "conversation-choice");
      const input = el("input"); input.type = q.kind === "multiple" ? "checkbox" : "radio"; input.name = "choice-" + key; input.value = o.id;
      input.checked = (open ? draft.choices : event?.choices || []).includes(o.id); input.disabled = !open;
      input.onchange = () => {
        draft.choices = [...options.querySelectorAll("input:checked")].map(node=>node.value);
      };
      const content = el("span"); content.append(el("strong", o.label)); if (o.description) content.append(el("small",o.description));
      label.append(input,content);option.append(label);options.append(option);
    }
    if (q.options.length) fields.append(options);
    if (open) {
      const note = el("textarea"); note.name = "note"; note.placeholder = q.kind === "text" ? "Your answer…" : "Add an optional note or another answer…";
      note.setAttribute("aria-label", "Answer or note for " + q.prompt); note.maxLength = 4000; note.value = draft.note; note.hidden = !draft.noteOpen;
      note.oninput = () => { draft.note = note.value; };
      const actions = el("div",null,"conversation-question-actions");
      if (q.kind !== "text") {
        const other = button("+ Other…", () => { draft.choices = []; options.querySelectorAll("input").forEach(input=>input.checked=false); draft.noteOpen = true; note.hidden = false; note.focus(); }, "conversation-replacement");
        const addNote = button("Add note", () => { draft.noteOpen = true; note.hidden = false; note.focus(); }, "conversation-replacement");
        actions.append(other,addNote);
      }
      fields.append(note);
      const send = el("button","Send answer","primary");send.type="submit";
      const skip = button("Skip", async () => { skip.disabled=true; if (await act({action:"skip",messageId:m.id,questionId:q.id,note:draft.note})) drafts.delete(key); else skip.disabled=false; });
      actions.append(send,skip);
      actions.setAttribute("role", "group");
      actions.setAttribute("aria-label", "Actions for question " + (index + 1) + ": " + q.prompt);
      const toolbar = el("div", null, "hr-sticky-actions conversation-question-toolbar");
      const identity = el("div", null, "hr-sticky-identity");
      const title = el("span", q.prompt);
      title.title = q.prompt;
      identity.append(title, el("small", "#" + q.id));
      toolbar.append(heading, identity, actions);
      card.prepend(toolbar);
      card.onsubmit = async event => {
        event.preventDefault();
        if (!draft.choices.length && !draft.note.trim()) { $("status").textContent="Choose an option or enter an answer."; return; }
        send.disabled = skip.disabled = true;
        if (await act({action:"answer",messageId:m.id,questionId:q.id,choices:draft.choices,note:draft.note})) drafts.delete(key);
        else send.disabled = skip.disabled = false;
      };
    } else if (event?.note) fields.append(el("p", event.note, "conversation-description"));
    card.append(fields);
    return card;
  }
  function jump(messageId, questionId) {
    const target = document.getElementById("question-" + messageId + "-" + questionId);
    $("open-questions").open = false;
    target?.scrollIntoView?.({block:"nearest"});target?.focus({preventScroll:true});
  }
  function renderDetail() {
    const t = thread();
    $("footer").hidden = !t;
    $("back").hidden = !t;
    page.classList.toggle("conversation-selected", !!t);
    $("title").textContent = t?.title || "Select a conversation";
    $("meta").textContent = t ? t.agent + " · " + name(t.scope) : "";
    const signature = JSON.stringify(t ? [t.id, t.messages.map(m=>[m.id,m.message,m.events]),t.openQuestions,t.artifacts,t.deliveries,[...newInView]] : null);
    if (detailSignature === signature) return;
    detailSignature = signature;
    $("identifiers").replaceChildren(...(t ? [identifier("Thread ID", t.id)] : []));
    clearThumbnails();
    const messages = $("messages");
    const scroll = messages.scrollTop;
    messages.replaceChildren();
    if (!t) { messages.append(el("p","Approved agent requests appear here.","empty")); return; }
    const timeline = t.messages.flatMap(m=>[{at:m.publishedAt,m},...(m.events||[]).map(event=>({at:event.at,event,m}))]).sort((a,b)=>a.at.localeCompare(b.at));
    const transcript = [t.title, ...timeline.map(({m, event}) => (event ? "You" : m.message.agent) + ":\n" +
      (event ? eventCopyText(m.message, event) : messageCopyText(m.message)))].join("\n\n");
    $("identifiers").append(window.hrCopyContent(transcript, "Copy full conversation"));
    for (const entry of timeline) {
      const m = entry.m;
      const article = el("article",null,entry.event?"conversation-human-message":"conversation-message");
      const head = el("header",null,"conversation-message-head");
      head.append(el("strong",entry.event?"You":m.message.agent),el("small",name(t.scope)),el("time",time(entry.at)));
      if (!entry.event && newInView.has(m.id)) head.append(el("small","New","conversation-new"));
      article.append(head);
      if (entry.event) {
        const e=entry.event;
        head.append(el("small",t.deliveries?.[e.handoffId]==="acknowledged"?"Acknowledged":"Sent"));
        const text = eventCopyText(m.message, e);
        article.append(el("p", text, "conversation-message-text"), window.hrCopyContent(text, "Copy reply"));
      } else {
        article.append(identifier("Message ID", m.id), identifier("Request ID", m.message.requestId), window.hrCopyContent(messageCopyText(m.message), "Copy message and questions"), el("p",m.message.text,"conversation-message-text"));
        m.message.questions.forEach((q,i)=>article.append(questionCard(t,m,q,i)));
        if (m.message.attachments.length) {
          const files=el("div",null,"conversation-attachments");
          files.append(el("small",m.message.attachments.length+" attachments"));
          const tiles=el("div",null,"conversation-file-grid");
          for(const id of m.message.attachments)tiles.append(attachment(t.artifacts.find(a=>a.id===id),id));
          files.append(tiles);article.append(files);
        }
      }
      messages.append(article);
    }
    messages.scrollTop=scroll;
    const questions=$("question-menu");questions.replaceChildren();
    $("question-count").textContent=t.openQuestions.length+" open question"+(t.openQuestions.length===1?"":"s");
    $("open-questions").hidden=!t.openQuestions.length;
    t.openQuestions.forEach((q,i)=>{
      const row=el("div",null,"conversation-question-link");
      row.append(button((i+1)+". "+q.prompt,()=>jump(q.messageId,q.questionId),"conversation-jump"),button("Re-ask in a new message",async()=>{await act({action:"reask",messageId:q.messageId,questionId:q.questionId});$("open-questions").open=false;},"conversation-replacement"));
      questions.append(row);
    });
    window.hrRecordControls?.syncPage("conversations-page");
  }
  function selectThread(id) {
    onSelect?.();
    if (selected!==id) {
      selected=id; detailSignature=null;newInView.clear();
      const chosen=thread(),seen=chosen?.messages.find(m=>m.id===id)?.seen||[];
      for(const m of chosen?.messages||[])if(!seen.includes(m.id))newInView.add(m.id);
      $("reply-text").value=replyDrafts.get(id)||""; $("reply").hidden=true;
      $("reply-toggle").setAttribute("aria-expanded","false");$("status").textContent="";
    }
    renderList();renderDetail();
    const t=thread();
    if(t?.unread) void markRead(t);
  }
  async function markRead(t) {
    if (reading || page.hidden || document.hidden || !t?.unread) return;
    reading = true;
    try { await request(api+"/"+t.id+"/action",{action:"read",messageIds:t.messages.map(m=>m.id)}); }
    catch(error) { $("status").textContent=error.message; return; }
    finally { reading=false; }
    // Refresh after the current request settles, rather than await itself.
    if (loading) void loading.then(refresh); else void refresh();
  }
  function refresh() {
    if (loading) return loading;
    loading = (async () => {
      try {
        threads=(await request(api)).threads;
        const waiting=threads.filter(t=>t.group==="waiting").length;
        if (!roster) { $("count").textContent=String(waiting);$("count").hidden=!waiting; }
        renderList();
        if (!page.hidden) {
          const t=thread(), seen=t?.messages.find(m=>m.id===t.id)?.seen||[];
          for(const m of t?.messages||[])if(!seen.includes(m.id))newInView.add(m.id);
          renderDetail();
          if(t?.unread) void markRead(t);
        }
        roster?.();
      } catch(error) {$("status").textContent=error.message;}
      finally {loading=null;}
    })();
    return loading;
  }
  $("search").oninput=renderList;$("project").onchange=()=>{renderList();roster?.();};$("agent").onchange=renderList;
  function close(){if(!selected)return;selected=null;listSignature=detailSignature=null;renderList();renderDetail();}
  $("back").onclick=close;
  $("reply-toggle").onclick=()=>{
    $("reply").hidden=!$("reply").hidden;$("reply-toggle").setAttribute("aria-expanded",String(!$("reply").hidden));
    if(!$("reply").hidden)$("reply-text").focus();
  };
  $("reply-text").oninput=()=>replyDrafts.set(selected,$("reply-text").value);
  $("reply").onsubmit=async event=>{
    event.preventDefault();const id=selected,note=$("reply-text").value.trim(),send=$("reply").querySelector("button");
    if(!note)return;send.disabled=true;
    try{if(await act({action:"reply",note})){replyDrafts.delete(id);if(selected===id){$("reply-text").value="";$("reply").hidden=true;$("reply-toggle").setAttribute("aria-expanded","false");}}}
    finally{send.disabled=false;}
  };
  document.addEventListener("keydown",event=>{
    if(page.hidden||event.isComposing||event.repeat)return;
    const typing=event.target.closest?.("input,textarea,select,[contenteditable=true]");
    if(event.key==="Escape"&&$("open-questions").open){$("open-questions").open=false;$("question-count").focus();event.preventDefault();}
    else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="k"){(inboxFilters ? document.getElementById("workspace-query") : $("search")).focus();event.preventDefault();}
    else if(!typing&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&selected){
      if(event.key.toLowerCase()==="r"){$("reply-toggle").click();event.preventDefault();}
      else if(event.key.toLowerCase()==="q"&&!$("open-questions").hidden){$("open-questions").open=!$("open-questions").open;$("question-count").focus();event.preventDefault();}
    }
  });
  window.hrConversations={refresh,close,hasSelection:()=>Boolean(selected),init(hooks){roster=hooks.roster;onSelect=hooks.onSelect;onShortcut=hooks.onShortcut;roster?.();},
    setInboxFilters(filters){inboxFilters=filters; if(!filters.visible)close(); renderList();},setVisible(visible){$("agents").hidden=!visible||!threads.length;},
    projects:()=>[...new Set(threads.map(t=>t.scope))], project:()=>$("project").value,
    waiting:scope=>threads.filter(t=>t.group==="waiting"&&(!scope||t.scope===scope)).length,
    setProject(scope){const select=$("project");if(scope&&![...select.options].some(o=>o.value===scope))select.append(new Option(name(scope),scope));select.value=scope;renderList();roster?.();}};
  void refresh();
  setInterval(()=>{if(!document.hidden)void refresh();},2500);
})();
