(() => {
  const doc = document;
  const list = doc.getElementById("admission-list");
  const count = doc.getElementById("admission-count");
  const status = doc.getElementById("admission-status");
  const filter = doc.getElementById("admission-filter");
  const form = doc.getElementById("admission-settings");
  const reviewerForm = doc.getElementById("reviewer-settings");
  let reviewerDirty = false;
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
  const pending = item => ["queued", "awaiting-human", "revising"].includes(item.state);
  const label = (tag, value, className) => {
    const node = doc.createElement(tag);
    node.textContent = value;
    if (className) node.className = className;
    return node;
  };
  async function request(url, method = "GET", data) {
    const response = await fetch(url, { method, cache: "no-store",
      headers: { "x-human-review-token": doc.body.dataset.token,
        "x-human-review-decision": doc.body.dataset.decisionToken,
        ...(data ? { "content-type": "application/json" } : {}) },
      ...(data ? { body: JSON.stringify(data) } : {}) });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Review request failed.");
    return payload;
  }
  function render() {
    if (!snapshot) return;
    if (!themePending) {
      if (widget) doc.documentElement.dataset.theme = snapshot.settings.theme || "light";
      else window.dispatchEvent(new CustomEvent("hr-theme", { detail: snapshot.settings.theme }));
    }
    const awaiting = snapshot.submissions.filter(item => item.state === "awaiting-human").length;
    count.textContent = String(awaiting);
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
      for (const [key, value] of Object.entries(snapshot.settings.reviewer)) {
        const field = reviewerForm.elements.namedItem(key);
        if (field) field.value = value;
      }
      updateReviewerFields();
    }
    const visible = snapshot.submissions.filter(item => widget ? item.state === "awaiting-human" : filter.value === "all" || (filter.value === "pending" ? pending(item) : !pending(item)));
    const nextSignature = JSON.stringify(visible);
    if (nextSignature === signature) return;
    signature = nextSignature;
    list.replaceChildren();
    if (!visible.length) list.append(label("p", "No matching submissions.", "empty"));
    for (const item of visible.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      const article = doc.createElement("article");
      article.className = "admission-card";
      article.append(label("small", item.scope + " · " + (item.kind || "note") + " · Revision " + item.revision),
        label("strong", item.text.split("\n")[0]), label("p", item.state.replaceAll("-", " "), "hint"),
        label("p", item.text, "admission-text"));
      if (item.reviewSkipped) article.append(label("p", "AI reviewer disabled — manual decision required.", "hint"));
      if (item.review) {
        const review = item.review;
        const metric = review.judgments ? " decision score" : "% confidence";
        const score = Math.round(review.confidence * 100) + (review.judgments ? "%" : "");
        article.append(label("p", "Reviewer: " + review.verdict + (review.verdict === "uncertain" && review.judgments ? "" : " · " + score + metric), "admission-verdict"),
          label("p", review.summary, "hint"));
        if (review.checks) {
          const criteria = doc.createElement("ul");
          criteria.className = "admission-criteria";
          for (const [key, result] of Object.entries({ ...review.checks, ...(review.policyCheck ? { policy: review.policyCheck } : {}) })) {
            const check = label("li", key + ": " + result);
            check.dataset.result = result;
            criteria.append(check);
          }
          article.append(criteria);
        }
        if (review.decisionModel) article.append(label("p", "Model: " + review.decisionModel.split(/[/\\]/).at(-1), "hint"));
        if (review.provenance === "unverified") article.append(label("p", "Human confirmation required for user authorization.", "hint"));
      }
      if (item.state === "awaiting-human") {
        const feedback = doc.createElement("textarea");
        feedback.setAttribute("aria-label", "Revision feedback");
        feedback.placeholder = "Optional revision feedback";
        feedback.value = drafts.get(item.id) || "";
        feedback.addEventListener("input", () => drafts.set(item.id, feedback.value));
        const actions = doc.createElement("div");
        actions.className = "admission-actions";
        for (const [action, title] of [["approve", "Approve"], ["decline", "Decline"], ["regenerate", "Regenerate"]]) {
          const style = widget
            ? { approve: "wa-brand", decline: "wa-danger wa-outlined", regenerate: "wa-outlined" }[action]
            : action === "approve" ? "primary" : "status";
          const button = label("button", title, style);
          button.type = "button";
          button.disabled = action === "regenerate" && item.revision >= 4;
          button.addEventListener("click", async () => {
            for (const control of actions.children) control.disabled = true;
            try {
              await request(endpoint + "/" + item.id + "/decision", "POST", { action, revision: item.revision, feedback: feedback.value });
              drafts.delete(item.id);
              signature = null;
              await refresh();
            } catch (error) {
              status.textContent = error.message;
              for (const control of actions.children) control.disabled = false;
            }
          });
          actions.append(button);
        }
        article.append(feedback, actions);
      }
      list.append(article);
    }
  }
  async function refresh() {
    if (busy) return;
    busy = true;
    try { snapshot = await request(endpoint); render(); }
    catch (error) { status.textContent = error.message; }
    finally { busy = false; }
  }
  filter?.addEventListener("change", () => { signature = null; render(); });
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
    compatible: "Set HUMAN_REVIEW_COMPATIBLE_API_KEY for remote endpoints. Loopback endpoints may be unauthenticated.",
  };
  function updateReviewerFields() {
    if (!reviewerForm) return;
    const fields = reviewerForm.elements;
    const provider = fields.provider.value;
    const enabled = fields.reviewerEnabled.checked;
    fields.provider.disabled = !enabled;
    fields.model.disabled = !enabled;
    doc.getElementById("reviewer-test").disabled = !enabled;
    const endpointEnabled = enabled && ["ollama", "compatible"].includes(provider);
    doc.getElementById("reviewer-endpoint").hidden = !endpointEnabled;
    fields.baseUrl.disabled = !endpointEnabled;
    fields.baseUrl.required = endpointEnabled;
    fields.baseUrl.placeholder = provider === "ollama" ? "http://127.0.0.1:11434" : "http://127.0.0.1:1234/v1";
    const local = provider === "system-one";
    fields.model.required = enabled && !["codex", "system-one"].includes(provider);
    fields.model.placeholder = local ? "default" : "Provider default";
    doc.getElementById("reviewer-model-label").textContent = local ? "Local model profile" : "Model";
    if (local) fields.model.setAttribute("list", "reviewer-profiles");
    else fields.model.removeAttribute("list");
    const reasoningEnabled = enabled && !endpointEnabled && !local;
    doc.getElementById("reviewer-reasoning").hidden = !reasoningEnabled;
    fields.reasoning.disabled = !reasoningEnabled;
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
    let profilesLoaded = false;
    async function loadProfiles() {
      if (profilesLoaded || reviewerForm.elements.provider.value !== "system-one") return;
      try {
        const { profiles } = await request(endpoint + "/reviewer/models");
        const options = profiles.filter(profile => profile.available !== false).map(profile => {
          const option = doc.createElement("option");
          option.value = profile.name;
          option.label = profile.model || profile.name;
          return option;
        });
        doc.getElementById("reviewer-profiles").replaceChildren(...options);
        profilesLoaded = true;
      } catch { result.textContent = "Local model inventory unavailable. Check jev-droid models."; }
    }
    reviewerForm.elements.model.addEventListener("focus", () => void loadProfiles());
    reviewerForm.elements.provider.addEventListener("change", () => {
      reviewerDirty = true;
      reviewerForm.elements.model.value = "";
      reviewerForm.elements.reasoning.value = "default";
      const provider = reviewerForm.elements.provider.value;
      reviewerForm.elements.baseUrl.value = provider === "ollama" ? "http://127.0.0.1:11434" : provider === "compatible" ? "http://127.0.0.1:1234/v1" : "";
      updateReviewerFields();
      void loadProfiles();
    });
    reviewerForm.addEventListener("submit", async event => {
      event.preventDefault();
      const save = reviewerForm.querySelector('[type="submit"]');
      save.disabled = true;
      try {
        const reviewerEnabled = reviewerForm.elements.reviewerEnabled.checked;
        const response = await request(endpoint + "/settings", "PATCH", { reviewerEnabled, ...(reviewerEnabled ? { reviewer: reviewerValues() } : {}) });
        reviewerDirty = false;
        if (snapshot) { snapshot.settings = response.settings; render(); }
        result.textContent = "Reviewer saved.";
      } catch (error) { result.textContent = error.message; }
      finally { save.disabled = false; }
    });
    testButton.addEventListener("click", async () => {
      if (!reviewerForm.reportValidity()) return;
      testButton.disabled = true;
      result.textContent = "Testing with synthetic data…";
      try {
        const response = await request(endpoint + "/reviewer/test", "POST", reviewerValues());
        result.textContent = response.ok ? "Connection and structured output verified." : response.error;
      } catch (error) { result.textContent = error.message; }
      finally { testButton.disabled = !reviewerForm.elements.reviewerEnabled.checked; }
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
      const restoreFocus = !expanded && panel.contains(doc.activeElement);
      panel.hidden = !expanded;
      toggle.setAttribute("aria-expanded", String(expanded));
      if (restoreFocus) toggle.focus();
    };
  }
  void refresh();
  if (!widget || !window.chrome?.webview) setInterval(() => { if (!doc.hidden) void refresh(); }, 2500);
})();
