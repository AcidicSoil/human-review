(() => {
  const showDialog = dialog => window.hrDialogs?.open(dialog) ?? dialog.showModal();
  const closeDialog = dialog => window.hrDialogs?.close(dialog) ?? dialog.close();
  const doc = document;
  const list = doc.getElementById("admission-list");
  const count = doc.getElementById("admission-count");
  const status = doc.getElementById("admission-status");
  const filter = doc.getElementById("admission-filter");
  const search = doc.getElementById("admission-search");
  const sort = doc.getElementById("admission-sort");
  const group = doc.getElementById("admission-group");
  const groupFilter = doc.getElementById("admission-review-group-filter");
  const projectFilter = doc.getElementById("admission-project-filter");
  function groupLabel(item) {
    switch (group?.value) {
      case "review": return reviewGroupFor(item)?.name || "Ungrouped";
      case "project": return item.scope;
      case "status": return item.resourceWait ? "Waiting for resources" : ({ "awaiting-human": "Needs decision", queued: "Reviewing", revising: "Revision requested", published: "Approved", declined: "Declined", withdrawn: "Withdrawn", "saved-note": "Saved note" })[item.state] || item.state;
      case "kind": return ({ note: "Note", edit: "Edit", report: "Issue report", message: "Agent message", "existing-note": "Existing note" })[item.kind || "note"] || item.kind;
      default: return "";
    }
  }
  function compareSubmissions(a, b) {
    const byGroup = groupLabel(a).localeCompare(groupLabel(b));
    if (byGroup) return byGroup;
    const first = Date.parse(a.updatedAt), second = Date.parse(b.updatedAt);
    if (!Number.isFinite(first)) return Number.isFinite(second) ? 1 : a.id.localeCompare(b.id);
    if (!Number.isFinite(second)) return -1;
    return (sort?.value === "oldest" ? 1 : -1) * (first - second);
  }
  const form = doc.getElementById("admission-settings");
  const reviewerForm = doc.getElementById("reviewer-settings");
  let reviewerDirty = false, reviewerTesting = false;
  const endpoint = "/api/notepad/admission";
  const widget = doc.body.hasAttribute("data-widget");
  let themeWrite = Promise.resolve(), themePending = 0;
  function setTheme(theme) {
    if (!["light", "dark"].includes(theme)) return Promise.resolve();
    themePending++;
    const write = themeWrite.then(() => request(endpoint + "/settings", "PATCH", { theme }));
    themeWrite = write.catch(() => {}).finally(() => themePending--);
    return write;
  }
  let snapshot, signature, busy = false, settingsDirty = false, lastCount = null, trayKey;
  const drafts = new Map();
  const openFeedback = new Set();
  const openSubmissions = new Set();
  const inFlight = new Set();
  const selection = new Map(), collapsedGroups = new Set();
  let directDispatch = null, batchRunning = false, initialGrouping = true;
  const reviewGroupFor = item => (snapshot?.reviewGroups || []).find(group => group.submissionIds.includes(item.id));
  function matchesReviewGroup(item) {
    const chosen = groupFilter?.value;
    if (!chosen) return true;
    const membership = reviewGroupFor(item);
    if (chosen === "grouped") return Boolean(membership);
    if (chosen === "ungrouped") return !membership;
    return membership?.id === chosen;
  }
  function updateOptions(field, options) {
    const previous = field.value;
    const existing = Array.from(field.options, option => [option.value, option.textContent]);
    if (JSON.stringify(existing) !== JSON.stringify(options)) {
      field.replaceChildren(...options.map(([value,label]) => new Option(label,value)));
      field.value = options.some(([value]) => value === previous) ? previous : "";
    }
    return field.value !== previous;
  }
  function syncGroupFilters() {
    if (!groupFilter || !projectFilter) return;
    const groups = [...(snapshot.reviewGroups || [])].toSorted((a,b) => a.name.localeCompare(b.name));
    const groupChanged = updateOptions(groupFilter, [["","All groups"],["grouped","Grouped submissions"],["ungrouped","Without a group"],
      ...groups.map(entry => [entry.id,entry.name])]);
    if (groupChanged) projectFilter.value = "";
    const scopes = [...new Set(snapshot.submissions.filter(item => matchesReviewGroup(item) &&
      (filter.value === "deleted" ? item.historyDeletedAt : !item.historyDeletedAt)).map(item => item.scope))].toSorted((a,b) => a.localeCompare(b));
    const projectChanged = updateOptions(projectFilter, [["","All projects"],...scopes.map(scope => [scope,scope])]);
    if (groupChanged || projectChanged) { selection.clear(); page = 0; }
  }
  function matchesProject(item) { return !projectFilter?.value || item.scope === projectFilter.value; }
  const selectionStamp = item => JSON.stringify([item.revision, item.reviewRound, item.state, item.updatedAt, item.publishedNote, item.historyDeletedAt]);
  function select(items, checked) {
    const next = new Map(selection);
    for (const item of items) {
      if (!checked) next.delete(item.id);
      else if (!item.historyDeletedAt) next.set(item.id, item);
    }
    if (next.size > 100) { status.textContent = "Select at most 100 submissions."; return; }
    selection.clear();
    for (const [id,item] of next) selection.set(id,item);
    signature = null;
    render();
  }
  function toggleGroup(id) {
    if (collapsedGroups.has(id)) collapsedGroups.delete(id); else collapsedGroups.add(id);
    signature = null; render();
  }
  function openDispatch(item) { directDispatch = { action:"dispatch", items:[item] }; signature = null; render(); }
  function closeDispatch() { directDispatch = null; signature = null; render(); }
  async function groupChange(payload) {
    await request(endpoint + "/groups", "POST", payload);
    group.value = "review";
    page = 0;
    signature = null;
    await refresh();
  }
  async function dispatch(payload) {
    const result = await request(endpoint + "/dispatch", "POST", payload);
    status.textContent = "Queued " + result.dispatch.deliveries.length + " project handoffs. Track receipts on each note.";
    for (const row of payload.selections) selection.delete(row.submissionId);
    signature = null;
    await refresh();
  }
  async function batchDecision(action, items) {
    if (batchRunning || items.some(item => inFlight.has(item.id))) throw new Error("A selected submission is already being processed.");
    batchRunning = true;
    for (const item of items) inFlight.add(item.id);
    signature = null; render();
    const failures = [];
    try {
      for (const item of items) {
        try {
          await request(endpoint + "/" + item.id + "/decision", "POST", { action, revision:item.revision,
            reviewRound:item.reviewRound ?? 0, feedback:action === "reevaluate" ? "" : drafts.get(item.id) || "" });
          selection.delete(item.id);
          if (action !== "reevaluate") { drafts.delete(item.id); openFeedback.delete(item.id); }
        } catch (error) { failures.push("#" + item.id.slice(0,8) + ": " + error.message); }
      }
      status.textContent = (items.length-failures.length) + " of " + items.length + " decisions applied." + (failures.length ? " " + failures.join(" · ") : "");
      await refresh();
    } finally {
      for (const item of items) inFlight.delete(item.id);
      batchRunning = false; signature = null; render();
    }
  }
  const pageSize = 20;
  let page = 0, pageCount = 1;
  const results = doc.getElementById("admission-results");
  const pageRange = doc.getElementById("admission-page-range");
  const pageButtons = ["first", "prev", "next", "last"].map(name => doc.getElementById("admission-" + name + "-page"));
  function pageBoundaries(items) {
    if (groupFilter?.value && !["grouped", "ungrouped"].includes(groupFilter.value)) return [0, items.length];
    const boundaries = [0];
    const grouped = group?.value && group.value !== "none";
    let start = 0;
    for (let index = 0; index < items.length;) {
      let end = index + 1;
      if (grouped) {
        const label = groupLabel(items[index]);
        while (end < items.length && groupLabel(items[end]) === label) end++;
      }
      if (index > start && end - start > pageSize) {
        boundaries.push(index);
        start = index;
      }
      index = end;
    }
    boundaries.push(items.length);
    return boundaries;
  }
  function pageItems(items) {
    if (!pageRange) return items;
    const boundaries = pageBoundaries(items);
    pageCount = boundaries.length - 1;
    page = Math.max(0, Math.min(page, pageCount - 1));
    const start = boundaries[page];
    const end = boundaries[page + 1];
    const range = items.length ? (start + 1) + "–" + end + " of " + items.length : "0 of 0";
    if (pageRange.textContent !== range) pageRange.textContent = range;
    doc.getElementById("admission-page-number").textContent = "Page " + (page + 1) + " of " + pageCount;
    pageButtons[0].disabled = pageButtons[1].disabled = page === 0;
    pageButtons[2].disabled = pageButtons[3].disabled = page === pageCount - 1;
    return items.slice(start, end);
  }
  function goToPage(target) {
    page = target;
    if (results) results.scrollTop = 0;
    render();
  }
  const pending = item => ["queued", "awaiting-human", "revising"].includes(item.state);
  function submissionCopyText(item) {
    const review = item.review;
    if (!review) return item.text;
    return [item.text, "", "AI review: " + review.verdict, review.summary,
      ...Object.entries({ ...review.checks, ...(review.policyCheck ? { policy: review.policyCheck } : {}) }).map(([key, value]) => key + ": " + value),
      review.decisionModel && "Model: " + review.decisionModel].filter(value => value != null).join("\n");
  }

  async function request(url, method = "GET", data) {
    const response = await fetch(url, { method, cache: "no-store",
      headers: { "x-human-review-token": doc.body.dataset.token,
        "x-human-review-decision": doc.body.dataset.decisionToken,
        ...(data ? { "content-type": "application/json" } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}) });
    let payload;
    try { payload = await response.json(); }
    catch {
      if (response.status === 404) throw new Error("Review endpoint not found (HTTP 404). Restart Human Review and reopen this window before retrying.");
      throw new Error("Review server returned an invalid response (HTTP " + response.status + ").");
    }
    if (!response.ok) throw new Error(payload.error || "Review request failed (HTTP " + response.status + ").");
    return payload;
  }
  const historyDialog = doc.getElementById("admission-history-dialog");
  let historyIntent = null;
  function openHistoryAction(item, action, feedback) {
    const note = item.publishedNote;
    historyIntent = { id: item.id, revision: item.revision, expectedState: item.state,
      expectedUpdatedAt: item.updatedAt, expectedNote: note ?? null, action, feedback };
    doc.getElementById("admission-history-title").textContent = ({ delete: "Delete submission history?", regenerate: "Regenerate submission?", reopen: "Reopen submission?", restore: "Restore history?", "cancel-revision": "Cancel revision request?" })[action];
    doc.getElementById("admission-history-warning").textContent = note && action === "delete"
      ? "This will also permanently delete the original approved note from its notebook."
      : note && action === "regenerate" ? "This will request a revision of the original approved note. The note remains unchanged until the replacement is approved."
      : action === "cancel-revision" ? "Cancel this outstanding revision request. A previously delivered handoff cannot be recalled; any late revision will be rejected."
      : action === "restore" ? "Restore the history entry only. A deleted approved note will not be restored."
      : action === "delete" ? "Remove this entry from visible history. Published conversations are retained."
      : action === "regenerate" ? "Send the project agent a revision request."
      : "Return this declined submission to review.";
    doc.getElementById("admission-history-target").textContent = note ? "Approved note: " + note.id + " · " + note.owner : "Submission: " + item.id;
    doc.getElementById("admission-history-status").textContent = "";
    doc.getElementById("admission-history-confirm").textContent = ({ delete: note ? "Delete note and history" : "Delete history", regenerate: "Regenerate", reopen: "Reopen", restore: "Restore history", "cancel-revision": "Cancel revision" })[action];
    doc.getElementById("admission-history-confirm").className = action === "delete" ? "status delete confirm" : "primary";
    showDialog(historyDialog);
  }
  doc.getElementById("admission-history-cancel")?.addEventListener("click", () => {
    historyIntent = null;
    closeDialog(historyDialog);
  });
  doc.getElementById("admission-history-form")?.addEventListener("submit", async event => {
    event.preventDefault();
    if (!historyIntent) return;
    const intent = historyIntent;
    const confirm = doc.getElementById("admission-history-confirm");
    const cancel = doc.getElementById("admission-history-cancel");
    confirm.disabled = cancel.disabled = true;
    try {
      await request(endpoint + "/" + intent.id + "/history", "POST", intent);
      drafts.delete(intent.id);
      openFeedback.delete(intent.id);
      historyIntent = null;
      closeDialog(historyDialog);
      signature = null;
      await refresh();
    } catch (error) {
      doc.getElementById("admission-history-status").textContent = error.message;
      await refresh();
    } finally { confirm.disabled = cancel.disabled = false; }
  });
  historyDialog?.addEventListener("cancel", event => {
    if (doc.getElementById("admission-history-confirm").disabled) event.preventDefault();
    else historyIntent = null;
  });

  function historyActions(item) {
    return item.state === "revising" ? [["cancel-revision", "Cancel revision"]]
      : item.historyDeletedAt ? [["restore", "Restore history"]]
      : item.state === "declined" ? [["reopen", "Reopen"], ["regenerate", "Regenerate"], ["delete", "Delete"]]
      : item.publishedNote ? [["regenerate", "Regenerate"], ["delete", "Delete"]]
      : [["delete", "Delete history"]];
  }

  async function decide(item, action, feedback) {
    if (inFlight.has(item.id)) return;
    inFlight.add(item.id);
    try {
      await request(endpoint + "/" + item.id + "/decision", "POST", { action, revision: item.revision, reviewRound: item.reviewRound ?? 0, feedback: action === "reevaluate" ? "" : feedback });
      if (action === "reevaluate") status.textContent = "Submission queued for reevaluation.";
      else {
        drafts.delete(item.id);
        openFeedback.delete(item.id);
      }
      signature = null;
      await refresh();
    } catch (error) { status.textContent = error.message; }
    finally {
      inFlight.delete(item.id);
      signature = null;
      render();
    }
  }

  function render() {
    if (!snapshot) return;
    if (!themePending) {
      if (widget) doc.documentElement.dataset.theme = snapshot.settings.theme || "light";
      else window.dispatchEvent(new CustomEvent("hr-theme", { detail: snapshot.settings.theme }));
    }
    const awaiting = snapshot.submissions.filter(item => item.state === "awaiting-human").length;
    count.textContent = String(awaiting);
    const pendingSummary = doc.getElementById("widget-pending-summary");
    if (pendingSummary) pendingSummary.textContent = awaiting ? awaiting + " awaiting review" : "You're all caught up";
    count.hidden = !awaiting || (widget && !snapshot.settings.badge);
    if (widget && window.chrome?.webview) {
      const theme = doc.documentElement.dataset.theme;
      const badge = snapshot.settings.badge ? awaiting : 0;
      const key = theme + ":" + badge;
      if (key !== trayKey) {
        trayKey = key;
        const image = new Image();
        image.onload = () => {
          if (trayKey !== key) return;
          const canvas = doc.createElement("canvas");
          canvas.width = canvas.height = 32;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.drawImage(image, 0, 0, 32, 32);
          if (badge) {
            const tokens = getComputedStyle(doc.documentElement);
            ctx.fillStyle = tokens.getPropertyValue("--warning").trim();
            ctx.beginPath(); ctx.arc(23, 23, 9, 0, 2 * Math.PI); ctx.fill();
            ctx.fillStyle = tokens.getPropertyValue("--warning-foreground").trim();
            ctx.font = "bold 10px system-ui";
            ctx.textAlign = "center"; ctx.textBaseline = "middle";
            ctx.fillText(badge > 99 ? "99+" : String(badge), 23, 23);
          }
          window.chrome.webview.postMessage("icon:" + canvas.toDataURL("image/png").split(",")[1]);
        };
        image.onerror = () => { if (trayKey === key) trayKey = undefined; };
        image.src = "/hr-brand/" + theme + "/favicon-32x32.png";
        doc.getElementById("widget-brand").src = image.src;
      }
    }
    if (lastCount !== null && awaiting > lastCount && snapshot.settings.notifications) status.textContent = "New submission requires your review.";
    lastCount = awaiting;
    const version = doc.getElementById("admission-policy-version");
    if (version) version.textContent = "Policy version " + snapshot.settings.policyVersion;
    if (form && !settingsDirty) {
      for (const [key, value] of Object.entries(snapshot.settings)) {
        const field = form.elements.namedItem(key);
        if (!field) continue;
        if (field.type === "checkbox") field.checked = value;
        else field.value = key.endsWith("Threshold") ? Math.round(value * 100) : value;
      }
    }
    if (form) {
      form.elements.automatic.disabled = snapshot.settings.reviewerEnabled === false;
      if (form.elements.automatic.disabled) form.elements.automatic.checked = false;
    }
    if (reviewerForm && !reviewerDirty && snapshot.settings.reviewer) {
      reviewerForm.elements.reviewerEnabled.checked = snapshot.settings.reviewerEnabled !== false;
      reviewerForm.elements.unloadAfterTest.checked = snapshot.settings.unloadAfterTest !== false;
      for (const [key, value] of Object.entries(snapshot.settings.reviewer)) {
        const field = reviewerForm.elements.namedItem(key);
        if (field) field.value = value;
      }
      updateReviewerFields();
    }
    if (!widget && initialGrouping) {
      initialGrouping = false;
      if (snapshot.reviewGroups?.length) group.value = "review";
    }
    syncGroupFilters();
    window.hrSettingsControls?.sync();
    const records = new Map(snapshot.submissions.map(item => [item.id,item]));
    for (const [id,item] of selection) {
      if (!records.has(id) || selectionStamp(records.get(id)) !== selectionStamp(item) || !matchesReviewGroup(records.get(id)) || !matchesProject(records.get(id))) selection.delete(id);
    }
    const visible = snapshot.submissions.filter(item => widget ? item.state === "awaiting-human" && !item.historyDeletedAt
      : filter.value === "deleted" ? Boolean(item.historyDeletedAt)
      : !item.historyDeletedAt && (filter.value === "all" || (filter.value === "pending" ? pending(item) : !pending(item))));
    const query = search?.value.trim().toLowerCase() || "";
    const matches = visible.filter(item => matchesReviewGroup(item) && matchesProject(item) && (!query || [
      item.id, item.noteId, item.sourceId, item.handoffId, item.scope, item.text,
      item.message?.threadId, item.message?.requestId, item.message?.title, reviewGroupFor(item)?.name,
    ].join(" ").toLowerCase().includes(query)));
    for (let index = 0; index < matches.length; index++) {
      const item = matches[index];
      if (item.state === "queued" && snapshot.resourceWait?.submissionId === item.id)
        matches[index] = { ...item, resourceWait: snapshot.resourceWait };
    }
    matches.sort(compareSubmissions);
    const current = pageItems(matches);
    const nextSignature = JSON.stringify([group?.value, snapshot.settings.reviewerEnabled, current,
      ...(widget ? [] : [snapshot.reviewGroups, snapshot.dispatches, snapshot.projects, matches.map(item=>[item.id,selectionStamp(item)]),
        [...selection.keys()], [...collapsedGroups], [...inFlight], directDispatch, batchRunning])]);
    if (nextSignature === signature) return;
    signature = nextSignature;
    if (!window.hrSubmissionReview) {
      signature = null;
      list.replaceChildren();
      status.textContent = "Review interface could not load. Reload the window or rebuild Human Review before deciding.";
      return;
    }
    window.hrSubmissionReview.render(current, { drafts, openFeedback, openSubmissions, inFlight, reviewerEnabled: snapshot.settings.reviewerEnabled !== false,
      ...(!widget ? { selection:[...selection.values()], selectedIds:new Set(selection.keys()), visibleIds:new Set(current.map(item=>item.id)),
        allMatches:matches, reviewGroups:snapshot.reviewGroups || [], dispatches:snapshot.dispatches || [], projects:snapshot.projects || [],
        groupMode:group?.value, collapsedGroups, directDispatch, batchRunning } : {}) },
      { copyText: submissionCopyText, historyActions, history: openHistoryAction, decide, groupLabel, reviewGroupFor,
        select, toggleGroup, groupChange, dispatch, batchDecision, openDispatch, closeDispatch });
  }
  async function refresh() {
    if (busy) return;
    busy = true;
    try { snapshot = await request(endpoint); render(); }
    catch (error) { status.textContent = error.message; }
    finally { busy = false; }
  }
  for (const field of [filter, sort, group]) field?.addEventListener("change", () => { signature = null; goToPage(0); });
  groupFilter?.addEventListener("change", () => {
    projectFilter.value = "";
    if (groupFilter.value) group.value = "review";
    selection.clear(); signature = null; goToPage(0);
  });
  projectFilter?.addEventListener("change", () => { selection.clear(); signature = null; goToPage(0); });
  search?.addEventListener("input", () => goToPage(0));
  const destinations = [() => 0, () => page - 1, () => page + 1, () => pageCount - 1];
  pageButtons.forEach((button, index) => button?.addEventListener("click", () => {
    goToPage(destinations[index]());
    if (button.disabled) results?.focus({ preventScroll: true });
  }));
  form?.addEventListener("input", () => { settingsDirty = true; });
  form?.addEventListener("submit", async event => {
    event.preventDefault();
    const patch = {};
    for (const field of form.elements) {
      if (!field.name) continue;
      patch[field.name] = field.type === "checkbox" ? field.checked : field.name.endsWith("Threshold") ? Number(field.value) / 100 : field.value;
    }
    try {
      await request(endpoint + "/settings", "PATCH", patch);
      settingsDirty = false;
      doc.getElementById("admission-settings-status").textContent = "Saved.";
      await refresh();
    } catch (error) { doc.getElementById("admission-settings-status").textContent = error.message; }
  });
  const authHints = {
    "system-one": "Uses downloaded models through jev-droid. No API key or cloud inference. Choose a configured local profile.",
    codex: "Uses the server user's existing Codex CLI login.",
    openai: "Set OPENAI_API_KEY in the Human Review server environment.",
    anthropic: "Set ANTHROPIC_API_KEY in the server environment.",
    openrouter: "Set OPENROUTER_API_KEY in the server environment.",
    gemini: "Set GEMINI_API_KEY (or GOOGLE_API_KEY) in the server environment.",
    ollama: "Uses the configured Ollama server. No API key is required.",
    lmstudio: "Generative JSON reviewer using the native LM Studio SDK. Set HUMAN_REVIEW_LMSTUDIO_API_TOKEN if authentication is required. For native decision probabilities, select System One and a configured local profile.",
    compatible: "Set HUMAN_REVIEW_COMPATIBLE_API_KEY for remote endpoints. Loopback endpoints may be unauthenticated.",
  };
  function updateReviewerFields() {
    if (!reviewerForm) return;
    const fields = reviewerForm.elements;
    const provider = fields.provider.value;
    const enabled = fields.reviewerEnabled.checked;
    fields.provider.disabled = !enabled;
    fields.model.disabled = !enabled;
    doc.getElementById("reviewer-test").disabled = !enabled || reviewerTesting;
    const endpointEnabled = enabled && ["ollama", "compatible", "lmstudio"].includes(provider);
    doc.getElementById("reviewer-endpoint").hidden = !endpointEnabled;
    fields.baseUrl.disabled = !endpointEnabled;
    fields.baseUrl.required = endpointEnabled;
    fields.baseUrl.placeholder = provider === "lmstudio" ? "ws://127.0.0.1:1234" : provider === "ollama" ? "http://127.0.0.1:11434" : "http://127.0.0.1:1234/v1";
    const local = provider === "system-one";
    fields.model.required = enabled && !["codex", "system-one"].includes(provider);
    fields.model.placeholder = local ? "default" : "Provider default";
    doc.getElementById("reviewer-model-label").textContent = local ? "Local model profile" : "Model";
    if (local || provider === "lmstudio") fields.model.setAttribute("list", "reviewer-profiles");
    else fields.model.removeAttribute("list");
    const reasoningEnabled = enabled && !endpointEnabled && !local;
    doc.getElementById("reviewer-reasoning").hidden = !reasoningEnabled;
    fields.reasoning.disabled = !reasoningEnabled;
    const unloadSupported = ["system-one", "lmstudio", "ollama"].includes(provider);
    doc.getElementById("reviewer-test-unload").hidden = !unloadSupported;
    fields.unloadAfterTest.disabled = !enabled || !unloadSupported;
    window.hrModelPicker?.sync();
    window.hrSettingsControls?.sync();
    doc.getElementById("reviewer-auth-hint").textContent = enabled ? authHints[provider] || "" : "No model requests are made while the review agent is disabled.";
  }
  function reviewerValues() {
    const fields = reviewerForm.elements;
    return { provider: fields.provider.value, model: fields.model.value,
      baseUrl: fields.baseUrl.disabled ? "" : fields.baseUrl.value,
      reasoning: fields.reasoning.disabled ? "default" : fields.reasoning.value };
  }
  if (reviewerForm) {
    const result = doc.getElementById("reviewer-settings-status");
    const testButton = doc.getElementById("reviewer-test");
    reviewerForm.addEventListener("input", () => { reviewerDirty = true; });
    reviewerForm.elements.reviewerEnabled.addEventListener("change", () => { reviewerDirty = true; updateReviewerFields(); });
    let profilesLoaded = "";
    async function loadProfiles() {
      const provider = reviewerForm.elements.provider.value;
      if (!["system-one", "lmstudio"].includes(provider)) return;
      const endpointValue = reviewerForm.elements.baseUrl.value;
      const cacheKey = JSON.stringify([provider, endpointValue]);
      if (profilesLoaded === cacheKey) return;
      try {
        const { profiles } = await request(endpoint + "/reviewer/models" + (provider === "lmstudio" ? "?provider=lmstudio&baseUrl=" + encodeURIComponent(endpointValue) : ""));
        if (reviewerForm.elements.provider.value !== provider || reviewerForm.elements.baseUrl.value !== endpointValue) return;
        const options = profiles.filter(profile => profile.available !== false).map(profile => {
          const option = doc.createElement("option");
          option.value = profile.name;
          option.label = profile.model || profile.name;
          return option;
        });
        doc.getElementById("reviewer-profiles").replaceChildren(...options);
        profilesLoaded = cacheKey;
        window.hrModelPicker?.sync();
      } catch { result.textContent = "Local model inventory unavailable. Check the selected provider endpoint."; }
    }
    reviewerForm.elements.model.addEventListener("focus", () => void loadProfiles());
    reviewerForm.elements.baseUrl.addEventListener("change", () => { profilesLoaded = ""; doc.getElementById("reviewer-profiles").replaceChildren(); window.hrModelPicker?.sync(); void loadProfiles(); });
    reviewerForm.elements.provider.addEventListener("change", () => {
      reviewerDirty = true;
      reviewerForm.elements.model.value = "";
      reviewerForm.elements.reasoning.value = "default";
      const provider = reviewerForm.elements.provider.value;
      doc.getElementById("reviewer-profiles").replaceChildren();
      profilesLoaded = "";
      reviewerForm.elements.baseUrl.value = provider === "lmstudio" ? "ws://127.0.0.1:1234" : provider === "ollama" ? "http://127.0.0.1:11434" : provider === "compatible" ? "http://127.0.0.1:1234/v1" : "";
      updateReviewerFields();
      void loadProfiles();
    });
    reviewerForm.addEventListener("submit", async event => {
      event.preventDefault();
      const save = reviewerForm.querySelector('[type="submit"]');
      save.disabled = true;
      try {
        const reviewerEnabled = reviewerForm.elements.reviewerEnabled.checked;
        const response = await request(endpoint + "/settings", "PATCH", { reviewerEnabled, unloadAfterTest: reviewerForm.elements.unloadAfterTest.checked, ...(reviewerEnabled ? { reviewer: reviewerValues() } : {}) });
        reviewerDirty = false;
        if (snapshot) { snapshot.settings = response.settings; render(); }
        result.textContent = "Reviewer saved.";
        await refresh();
      } catch (error) { result.textContent = error.message; }
      finally { save.disabled = false; }
    });
    testButton.addEventListener("click", async () => {
      if (reviewerTesting || !reviewerForm.reportValidity()) return;
      reviewerTesting = true;
      testButton.disabled = true;
      result.textContent = "Checking endpoint and structured output with synthetic data (up to 120 seconds, plus model cleanup)…";
      try {
        const response = await request(endpoint + "/reviewer/test", "POST", { ...reviewerValues(), unloadAfterTest: reviewerForm.elements.unloadAfterTest.checked });
        if (response.connectivity && response.structuredOutput) {
          const endpointResult = response.connectivity;
          const output = response.structuredOutput;
          result.textContent = [
            "Endpoint: " + endpointResult.status + (endpointResult.detail ? " — " + endpointResult.detail : ""),
            "Structured output: " + output.status + (output.detail ? " — " + output.detail : ""),
            output.attempts ? output.attempts + (output.attempts === 1 ? " attempt" : " attempts") : "",
            Number.isFinite(response.durationMs) ? "Elapsed: " + (response.durationMs / 1000).toFixed(1) + " seconds" : "",
            response.cleanup ? "Model cleanup: " + response.cleanup.status + (response.cleanup.detail ? " — " + response.cleanup.detail : "") : "",
            response.diagnosticId ? "Diagnostic ID: " + response.diagnosticId : "",
          ].filter(Boolean).join("\n");
        } else result.textContent = response.ok ? "Connection and structured output verified." : response.error;
      } catch (error) { result.textContent = error.message; }
      finally { reviewerTesting = false; testButton.disabled = !reviewerForm.elements.reviewerEnabled.checked; }
    });
    updateReviewerFields();
  }
  window.hrAdmission = { refresh, setTheme };
  if (widget) {
    const toggle = doc.getElementById("widget-toggle");
    const panel = doc.getElementById("widget-panel");
    const post = action => window.chrome?.webview?.postMessage(action);
    toggle.addEventListener("click", () => post("toggle"));
    doc.getElementById("widget-open").addEventListener("click", () => post("open"));
    doc.getElementById("widget-minimize").addEventListener("click", () => post("minimize"));
    window.hrWidgetExpanded = expanded => {
      const active = doc.activeElement;
      const restoreFocus = !expanded && panel.contains(active);
      panel.hidden = !expanded;
      toggle.hidden = expanded;
      toggle.setAttribute("aria-expanded", String(expanded));
      if (restoreFocus) toggle.focus();
      else if (expanded && active === toggle) doc.getElementById("widget-minimize").focus();
    };
  }
  void refresh();
  if (!widget || !window.chrome?.webview) setInterval(() => { if (!doc.hidden) void refresh(); }, 2500);
})();
