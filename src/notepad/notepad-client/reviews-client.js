export function createReviews({ getScopes, aggregateElement, notebookName, recordIdentifier, createCopyButton, compareRecordTimes, configureRecordBand, request, renderScopeOptions, showDialog, closeDialog }) {
let reviewsLoading = false;
function reviewLink(path, label) {
  const link = aggregateElement("a", label, "status");
  link.href = path;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  return link;
}

let reviewRecords = [];
let inspectedReview = null;
const reviewStatusLabels = { open: "Open", "feedback-waiting": "Feedback waiting", idle: "Idle" };
function reviewTitle(review) {
  return review.target.split("/").filter(Boolean).at(-1) || review.target;
}
function reviewAction(review) {
  if (review.activePath) return reviewLink(review.activePath, "Open native editor");
  const open = aggregateElement("button", "Prepare native editor", "primary");
  open.type = "button";
  open.addEventListener("click", () => void prepareNativeReview(review.target, review.owner));
  return open;
}
function renderReviewInspector(review) {
  const pane = document.getElementById("review-inspector");
  pane.replaceChildren();
  pane.hidden = !review;
  if (!review) return;
  const header = aggregateElement("header", undefined, "inspector-header");
  const close = aggregateElement("button", "×", "detail-close");
  close.type = "button";
  close.setAttribute("aria-label", "Close review details");
  close.addEventListener("click", () => {
    inspectedReview = null;
    renderReviewRows();
    document.querySelectorAll("[data-review-record]").forEach(row => { if (row.dataset.reviewRecord === review.key) row.focus(); });
  });
  header.append(close, aggregateElement("span", "Record details"));
  const body = aggregateElement("div", undefined, "inspector-body");
  const article = aggregateElement("article");
  const meta = aggregateElement("div", undefined, "inspector-meta");
  meta.append(aggregateElement("strong", review.owner ? notebookName(review.owner) : "Unassigned"),
    aggregateElement("small", review.owner || "No project owner"), recordIdentifier("Review ID", review.key));
  article.append(aggregateElement("h2", reviewTitle(review)), meta,
    aggregateElement("h3", "Artifact"), aggregateElement("p", review.target),
    aggregateElement("h3", "Review mode"), aggregateElement("p", review.mode));
  if (review.submissionRevision) article.append(aggregateElement("p", "Submission revision " + review.submissionRevision));
  const copyStatus = aggregateElement("small");
  copyStatus.setAttribute("role", "status");
  const copyText = [reviewTitle(review), "Review ID: " + review.key, "Project: " + (review.owner || "Unassigned"),
    "Artifact: " + review.target, "Review mode: " + review.mode, "Status: " + review.status,
    review.submissionRevision && "Submission revision: " + review.submissionRevision].filter(Boolean).join("\n");
  article.append(createCopyButton("content", copyText, copyStatus), copyStatus);
  body.append(article);
  const footer = aggregateElement("footer", undefined, "inspector-footer");
  footer.append(aggregateElement("span", reviewStatusLabels[review.status] || review.status),
    aggregateElement("span", undefined, "toolbar-spacer"), reviewAction(review));
  pane.append(header, body, footer);
  window.hrRecordControls?.sync();
}
function renderReviewRows() {
  const list = document.getElementById("review-list");
  const query = document.getElementById("review-query").value.toLowerCase().trim();
  const filter = document.getElementById("review-filter").value;
  const sort = document.getElementById("review-sort").value;
  const visible = reviewRecords.filter(review =>
    (getScopes() === null || getScopes().has(review.owner)) &&
    (filter === "all" || review.status === filter) &&
    (!query || [review.key, review.target, review.owner, review.mode].join(" ").toLowerCase().includes(query)))
    .sort((a, b) => compareRecordTimes(a.updatedAt, b.updatedAt, sort));
  list.replaceChildren();
  for (const state of ["open", "feedback-waiting", "idle"]) {
    const records = visible.filter(review => review.status === state);
    if (!records.length) continue;
    const section = aggregateElement("section");
    const band = aggregateElement("button", reviewStatusLabels[state] + "  " + records.length, "record-band");
    band.type = "button";
    configureRecordBand(section, band, JSON.stringify(["reviews", state, Boolean(query)]), Boolean(query));
    section.append(band);
    for (const review of records) {
      const row = aggregateElement("div", undefined, "workspace-aggregate-row review-row");
      const button = aggregateElement("button", undefined, "workspace-record");
      button.type = "button";
      button.dataset.reviewRecord = review.key;
      button.setAttribute("aria-pressed", String(inspectedReview === review.key));
      const subject = aggregateElement("strong", reviewTitle(review), "record-subject");
      subject.title = review.target;
      const timestamp = review.updatedAt ? new Date(review.updatedAt) : null;
      const shortId = aggregateElement("span", "#" + review.key.slice(0, 8), "note-short-id record-face-id");
      shortId.title = review.key;
      const end = aggregateElement("span", undefined, "record-end");
      const time = aggregateElement("time", timestamp && !Number.isNaN(timestamp.valueOf()) ? timestamp.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}) : "", "record-time");
      if (timestamp && !Number.isNaN(timestamp.valueOf())) {
        time.dateTime = review.updatedAt;
        time.title = timestamp.toLocaleString();
      }
      end.append(time, shortId);
      button.append(aggregateElement("span", review.owner ? notebookName(review.owner) : "Unassigned", "record-owner"),
        subject, aggregateElement("span", reviewStatusLabels[state], "record-status"), end);
      button.addEventListener("click", () => {
        inspectedReview = review.key;
        for (const rowButton of list.querySelectorAll("[data-review-record]")) rowButton.setAttribute("aria-pressed", String(rowButton === button));
        renderReviewInspector(review);
      });
      row.append(button); section.append(row);
    }
    list.append(section);
  }
  if (!visible.length) list.append(aggregateElement("p", "No matching reviews."));
  document.getElementById("review-count").textContent = visible.length + " records";
  renderReviewInspector(visible.find(review => review.key === inspectedReview));
  window.hrSettingsControls?.sync();
  window.hrRecordControls?.sync();
}
async function refreshReviews() {
  if (reviewsLoading) return;
  reviewsLoading = true;
  const status = document.getElementById("review-status");
  status.textContent = "Loading reviews…";
  try {
    const [result, available] = await Promise.all([
      request("GET", "/api/notepad/reviews"), request("GET", "/api/notepad/scopes"),
    ]);
    renderScopeOptions(document.getElementById("review-owner"), available.scopes, true);
    reviewRecords = result.reviews;
    renderReviewRows();
    status.textContent = result.reviews.length + " registered reviews";
  } catch (error) { status.textContent = "Could not load reviews: " + error.message; }
  finally { reviewsLoading = false; }
}

async function prepareNativeReview(target, owner) {
  const status = document.getElementById("review-create-dialog").open ? document.getElementById("review-create-status") : document.getElementById("review-status");
  try {
    const result = await request("POST", "/api/session", { target, ...(owner ? { reviewOwner: owner } : {}) });
    closeDialog(document.getElementById("review-create-dialog"));
    const link = reviewLink(result.path, "Open native editor");
    document.getElementById("review-launch").replaceChildren(link);
    await refreshReviews();
    link.focus();
  } catch (error) { status.textContent = error.message; }
}
document.getElementById("reviews-refresh").addEventListener("click", refreshReviews);
document.getElementById("review-query").addEventListener("input", renderReviewRows);
document.getElementById("review-filter").addEventListener("change", renderReviewRows);
document.getElementById("review-sort").addEventListener("change", renderReviewRows);
document.getElementById("review-reset").addEventListener("click", () => {
  document.getElementById("review-query").value = "";
  document.getElementById("review-filter").value = "all";
  document.getElementById("review-sort").value = "newest";
  renderReviewRows();
});
document.getElementById("review-new").addEventListener("click", () => {
  document.getElementById("review-create-status").textContent = "";
  const owner = document.getElementById("review-owner");
  if (getScopes()?.size === 1) owner.value = [...getScopes()][0];
  showDialog(document.getElementById("review-create-dialog"));
});
document.getElementById("review-create-cancel").addEventListener("click", () => closeDialog(document.getElementById("review-create-dialog")));
document.getElementById("review-open-form").addEventListener("submit", event => {
  event.preventDefault();
  void prepareNativeReview(document.getElementById("review-target").value.trim(), document.getElementById("review-owner").value);
});



return { refresh: refreshReviews, render: renderReviewRows };
}
