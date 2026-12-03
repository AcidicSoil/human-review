import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { JSDOM } from "jsdom";
import { serializeDocument, captureChecklist } from "../../src/browser-runtime/serialize.js";

import {
  createChecklistReviewHtml,
  generateChecklistArtifact,
  readChecklistSelections,
  validateChecklistInput,
} from "../../src/checklist-review/generator.js";

const techStack = {
  title: "Tech stack decisions",
  description: "Select every technology to include.",
  groups: [
    { id: "frontend", title: "Frontend", items: [
      { id: "react", label: "React", description: "UI rendering", checked: true },
      { id: "vue", label: "Vue" },
    ] },
    { id: "storage", title: "Database", items: [
      { id: "postgres", label: "PostgreSQL" },
    ] },
  ],
};

test("checklist validates grouped options and stable IDs", () => {
  assert.deepEqual(validateChecklistInput(techStack), techStack);
  assert.throws(() => validateChecklistInput({ ...techStack, groups: [
    techStack.groups[0], { id: "other", title: "Other", items: [
      { id: "react", label: "Duplicated" },
    ] },
  ] }), /duplicate/i);
  assert.throws(() => validateChecklistInput({
    title: "Unsafe", groups: [{ id: "frontend", title: "Frontend", items: [
      { id: "bad path", label: "Bad" },
    ] }],
  }), /id/i);
});

test("checklist HTML uses native labeled checkboxes, distinct layout, and safe text", () => {
  const html = createChecklistReviewHtml(techStack);
  assert.match(html, /<fieldset/);
  assert.match(html, /<legend>Frontend<\/legend>/);
  assert.match(html, /data-hr-choice="react"/);
  assert.match(html, /<input[^>]*data-hr-choice="react"[^>]*checked/);
  assert.match(html, /<label[^>]*>[\s\S]*<input[^>]*type="checkbox"/);
  assert.match(html, /id="hr-checklist-manifest"/);
  assert.match(html, /Check all that apply/);

  const doc = new JSDOM(html).window.document;
  const item = doc.querySelector("#hr-choice-react");
  assert.ok(item, "each choice needs a stable comment anchor");
  assert.equal(item.dataset.hrAnnotatable, "React");
  const comment = item.querySelector("button[data-hr-annotate]");
  assert.equal(comment?.type, "button");
  assert.equal(comment?.getAttribute("aria-label"), "Comment on React");
  assert.equal(comment.closest("label"), null, "comment button must not toggle checkbox");
  assert.ok(doc.querySelector("#hr-group-frontend button[data-hr-annotate]"),
    "group comments reuse the same annotation action");
  assert.equal(html.includes("human-review-editor"), false, "uses existing DOM autosave protocol");
  const escaped = createChecklistReviewHtml({
    title: "<img src=x>", groups: [{ id: "safe", title: "<b>Group</b>",
      items: [{ id: "item", label: "<script>bad</script>" }] }],
  });
  assert.doesNotMatch(escaped, /<script>bad<\/script>|<b>Group<\/b>|<img src=x>/);
});

test("reviewed checkbox selections recover canonical identifiers without changing source input", () => {
  const html = createChecklistReviewHtml(techStack);
  const initial = readChecklistSelections(html);
  assert.deepEqual(initial.selectedIds, ["react"]);
  assert.deepEqual(initial.selections, [
    { id: "react", label: "React", groupId: "frontend", group: "Frontend" },
  ]);
  const reviewed = html.replace(/(data-hr-choice="react"[^>]*?) checked/, "$1")
    .replace(/(data-hr-choice="postgres"[^>]*?)(>)/, '$1 checked$2');
  const selections = readChecklistSelections(reviewed);
  assert.deepEqual(selections.selectedIds, ["postgres"]);
  assert.deepEqual(selections.selections, [
    { id: "postgres", label: "PostgreSQL", groupId: "storage", group: "Database" },
  ]);
  assert.deepEqual(techStack.groups[0].items[0].checked, true);
});

test("checklist command generates offline HTML and extracts selected choices as JSON", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-checklist-"));
  try {
    const input = path.join(dir, "technologies.json");
    const output = path.join(dir, "technologies.checklist.review.html");
    fs.writeFileSync(input, JSON.stringify(techStack));
    const result = await generateChecklistArtifact(input, output);
    assert.equal(result.output, output);
    const html = fs.readFileSync(output, "utf8");
    assert.equal(readChecklistSelections(html).selectedIds[0], "react");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("native checkbox changes survive the existing DOM autosave serialization", async () => {
  const { JSDOM } = await import("jsdom");
  const { serializeDocument } = await import("../../src/browser-runtime/serialize.js");
  const { detectReviewMode } = await import("../../src/review-shared/review-modes.js");
  const html = createChecklistReviewHtml(techStack);
  assert.equal(detectReviewMode(html), "dom");
  const dom = new JSDOM(html);
  try {
    const react = dom.window.document.querySelector('[data-hr-choice="react"]');
    const postgres = dom.window.document.querySelector('[data-hr-choice="postgres"]');
    react.checked = false;
    postgres.checked = true;
    const saved = serializeDocument(dom.window.document);
    assert.deepEqual(readChecklistSelections(saved).selectedIds, ["postgres"]);
  } finally {
    dom.window.close();
  }
});

test("installed checklist runner works independently of the source checkout", async () => {
  const { installSkills } = await import("../../src/setup.js");
  const { spawnSync } = await import("node:child_process");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hr-checklist-standalone-"));
  try {
    installSkills(home, { global: true, home });
    const runner = path.join(home, ".agents/skills/human-review/human-review-checklist.mjs");
    const input = path.join(home, "choices.json");
    const artifact = path.join(home, "selection.review.html");
    for (const [inputData, expectedIds, expectedAnswers] of [
      [techStack, ["react"], undefined],
      [questionnaire, ["react", "postgres"], [["react"], ["postgres"], []]],
    ]) {
      fs.writeFileSync(input, JSON.stringify(inputData));
      const generate = spawnSync(process.execPath, [runner, input, artifact, "--no-open"], {
        encoding: "utf8", cwd: home, env: { ...process.env, NODE_PATH: "" },
      });
      assert.equal(generate.status, 0, generate.stderr);
      assert.ok(fs.existsSync(artifact));
      const extracted = spawnSync(process.execPath, [runner, "--extract", artifact], {
        encoding: "utf8", cwd: home, env: { ...process.env, NODE_PATH: "" },
      });
      assert.equal(extracted.status, 0, extracted.stderr);
      const result = JSON.parse(extracted.stdout);
      assert.deepEqual(result.selectedIds, expectedIds);
      assert.deepEqual(result.answers?.map(answer => answer.selectedIds), expectedAnswers);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("checklist group and option annotations reach the agent alongside choices", async () => {
  const { once } = await import("node:events");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hr-annotate-feedback-"));
  const previousState = process.env.HUMAN_REVIEW_STATE_DIR;
  process.env.HUMAN_REVIEW_STATE_DIR = path.join(root, "state");
  const { createServer } = await import("../../src/server.js");
  const file = path.join(root, "stack.review.html");
  fs.writeFileSync(file, createChecklistReviewHtml(techStack));
  let app = createServer();
  app.server.listen(0, "127.0.0.1");
  await once(app.server, "listening");
  let port = app.server.address().port;
  const request = async (route, method = "GET", body) => {
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers: { "x-human-review-token": app.token, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    assert.equal(response.ok, true, `Unexpected status ${response.status}`);
    return response.json();
  };
  try {
    let session = await request("/api/session", "POST", { target: file });
    for (const [selector, quote, feedback] of [
      ["#hr-group-frontend", "Frontend", "Keep the frontend minimal."],
      ["#hr-choice-react", "React", "Select only if the design needs it."],
    ]) {
      await request(`/api/page/${session.key}/comment`, "POST", {
        kind: "element", quote, anchor: { selector, label: quote }, feedback,
      });
    }
    const doc = new JSDOM(createChecklistReviewHtml(techStack)).window.document;
    doc.querySelector('[data-hr-choice="react"]').checked = false;
    doc.querySelector('[data-hr-choice="postgres"]').checked = true;
    const snapshot = captureChecklist(doc);
    const savedDraft = await request(`/api/page/${session.key}/checklist`, "POST", snapshot);
    assert.deepEqual(savedDraft.page.checklist.draft.items, snapshot.items);
    assert.equal(savedDraft.page.unsent.checklist, 1);
    assert.equal(savedDraft.page.checklist.submission, null);
    const closedForRestart = once(app.server, "close");
    app.dispose();
    await closedForRestart;
    app = createServer();
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    port = app.server.address().port;
    session = await request("/api/session", "POST", { target: file });
    const reopened = await request(`/api/page/${session.key}`);
    assert.deepEqual(reopened.checklist.draft.items, snapshot.items);

    await request(`/api/page/${session.key}/mode`, "POST", { dynamic: true });
    await request(`/api/page/${session.key}/send`, "POST",
      { sessionId: session.sessionId, note: "", checklist: snapshot });
    const batch = await request(`/api/poll?target=${encodeURIComponent(file)}`);
    assert.equal(batch.status, "feedback");
    assert.deepEqual(batch.pages[0].comments.map(item => item.anchor.selector),
      ["#hr-group-frontend", "#hr-choice-react"]);
    const submitted = batch.pages[0].checklist_review;
    assert.equal(submitted.revision, 1);
    assert.deepEqual(submitted.items.map(({id, checked}) => [id, checked]), [["react", false], ["vue", false], ["postgres", true]]);
    assert.deepEqual(submitted.selectedIds, ["postgres"]);
    assert.equal(submitted.comments.length, 2);
    const { spawnSync } = await import("node:child_process");
    const extract = () => JSON.parse(spawnSync(process.execPath, ["src/checklist-review/artifact.js", "--extract", file], { encoding: "utf8" }).stdout);
    assert.deepEqual(extract().selectedIds, ["postgres"]);
    assert.equal(extract().submissionStatus, "submitted");
    await fetch(`http://127.0.0.1:${port}/api/poll?target=${encodeURIComponent(file)}&ack=1`, {
      headers: { "x-human-review-token": app.token }, signal: AbortSignal.timeout(150),
    }).catch(() => {});
    assert.deepEqual(extract().selectedIds, ["postgres"], "submission survives acknowledgement");
    const closedAfterAck = once(app.server, "close");
    app.dispose();
    await closedAfterAck;
    app = createServer();
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    port = app.server.address().port;
    session = await request("/api/session", "POST", { target: file });
    assert.deepEqual((await request(`/api/page/${session.key}`)).checklist.submission.items, snapshot.items);
    const empty = {...snapshot, items: snapshot.items.map(item => ({...item, checked: false}))};
    await request(`/api/page/${session.key}/send`, "POST", {sessionId: session.sessionId, checklist: empty});
    assert.deepEqual(extract().selectedIds, []);
    assert.equal(extract().revision, 2);
    assert.equal(extract().submissionStatus, "submitted");
    const invalid = await fetch(`http://127.0.0.1:${port}/api/page/${session.key}/send`, {
      method: "POST", headers: {"x-human-review-token": app.token, "content-type": "application/json"},
      body: JSON.stringify({sessionId: session.sessionId, checklist: {...empty, items: []}}),
    });
    assert.equal(invalid.status, 400);
    assert.equal(extract().revision, 2);
    doc.defaultView.close();
  } finally {
    const closed = once(app.server, "close");
    app.dispose();
    await closed;
    if (previousState === undefined) delete process.env.HUMAN_REVIEW_STATE_DIR;
    else process.env.HUMAN_REVIEW_STATE_DIR = previousState;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

const questionnaire = {
  title: "Architecture questionnaire",
  description: "Choose the stack requirements.",
  questions: [
    { id: "frontend", prompt: "Which frontend framework?", type: "single", options: [
      { id: "react", label: "React", checked: true },
      { id: "vue", label: "Vue" },
    ] },
    { id: "storage", prompt: "Which data stores?", type: "multiple", options: [
      { id: "postgres", label: "PostgreSQL", checked: true },
      { id: "redis", label: "Redis" },
    ] },
    { id: "deploy", prompt: "Where should it deploy?", options: [
      { id: "vercel", label: "Vercel" },
      { id: "docker", label: "Docker" },
    ] },
  ],
};

test("questionnaires validate answer types and single-answer defaults", () => {
  assert.equal(validateChecklistInput(questionnaire), questionnaire);
  assert.throws(() => validateChecklistInput({
    ...questionnaire, groups: techStack.groups,
  }), /questions.*groups|groups.*questions/i);
  assert.throws(() => validateChecklistInput({
    ...questionnaire, questions: [
      { ...questionnaire.questions[0], type: "ranked" },
    ],
  }), /type/i);
  assert.throws(() => validateChecklistInput({
    ...questionnaire, questions: [{
      ...questionnaire.questions[0],
      options: questionnaire.questions[0].options.map(item => ({ ...item, checked: true })),
    }],
  }), /single|selected/i);
  assert.throws(() => validateChecklistInput({
    ...questionnaire, questions: [
      questionnaire.questions[0],
      { ...questionnaire.questions[1], options: [{ id: "react", label: "Repeated ID" }] },
    ],
  }), /duplicate/i);
});

test("questionnaire uses radio groups and multi-answer checkboxes with comment anchors", () => {
  const doc = new JSDOM(createChecklistReviewHtml(questionnaire)).window.document;
  const form = doc.querySelector("form");
  assert.match(doc.querySelector(".eyebrow").textContent, /QUESTIONNAIRE/);
  assert.equal(form.querySelectorAll("fieldset").length, 3);
  assert.equal(doc.querySelector("#hr-group-frontend legend").textContent.trim(),
    "1. Which frontend framework?");
  assert.match(doc.querySelector("#hr-group-frontend").textContent, /Choose one/i);
  const frontend = [...form.querySelectorAll("#hr-group-frontend input")];
  const storage = [...form.querySelectorAll("#hr-group-storage input")];
  assert.deepEqual(frontend.map(input => input.type), ["radio", "radio"]);
  assert.equal(frontend[0].name, frontend[1].name);
  assert.deepEqual(storage.map(input => input.type), ["checkbox", "checkbox"]);
  assert.equal(doc.querySelector("#hr-group-frontend").dataset.hrAnnotatable,
    "Which frontend framework?");
  assert.equal(doc.querySelector("#hr-choice-react button[data-hr-annotate]")
    ?.getAttribute("aria-label"), "Comment on React");
});

test("questionnaire advances one question at a time while retaining earlier answers", () => {
  const dom = new JSDOM(createChecklistReviewHtml(questionnaire), { runScripts: "dangerously" });
  try {
    const { document } = dom.window;
    const groups = [...document.querySelectorAll("form.checklist fieldset")];
    const visible = () => groups.filter(group => !group.hidden).map(group => group.dataset.hrGroup);
    const progress = document.querySelector("#hr-question-progress");
    const back = document.querySelector("#hr-question-back");
    const next = document.querySelector("#hr-question-next");
    const complete = document.querySelector("#hr-question-complete");

    assert.deepEqual(visible(), ["frontend"]);
    assert.match(progress.textContent, /1 of 3/);
    assert.equal(document.querySelector("#hr-question-next").type, "button");

    document.querySelector('[data-hr-choice="vue"]').click();
    assert.deepEqual(visible(), ["storage"], "radio selection advances automatically");
    assert.match(progress.textContent, /2 of 3/);

    document.querySelector('[data-hr-choice="redis"]').click();
    assert.deepEqual(visible(), ["storage"], "checkbox selection stays until Continue");
    next.click();
    assert.deepEqual(visible(), ["deploy"]);

    back.click();
    assert.deepEqual(visible(), ["storage"]);
    assert.equal(document.querySelector('[data-hr-choice="redis"]').checked, true);
    back.click();
    assert.equal(document.querySelector('[data-hr-choice="vue"]').checked, true);

    next.click();
    next.click();
    next.click();
    assert.deepEqual(visible(), []);
    assert.equal(complete.hidden, false, "completion is shown after the final question");
    assert.equal(next.hidden, true);
    back.click();
    assert.deepEqual(visible(), ["deploy"], "completion allows editing answers");

    const saved = serializeDocument(document);
    assert.deepEqual(readChecklistSelections(saved).answers.map(answer => answer.selectedIds),
      [["vue"], ["postgres", "redis"], []], "reviewed HTML retains all choices and unanswered items");

    const reloaded = new JSDOM(saved, { runScripts: "dangerously" });
    try {
      assert.deepEqual([...reloaded.window.document.querySelectorAll("form.checklist fieldset")]
        .filter(group => !group.hidden).map(group => group.dataset.hrGroup), ["frontend"]);
      assert.equal(reloaded.window.document.querySelector('[data-hr-choice="vue"]').checked, true);
    } finally {
      reloaded.window.close();
    }
  } finally {
    dom.window.close();
  }
});

test("grouped checklists keep every group visible without questionnaire navigation", () => {
  const dom = new JSDOM(createChecklistReviewHtml(techStack), { runScripts: "dangerously" });
  try {
    assert.equal(dom.window.document.querySelectorAll("form.checklist fieldset:not([hidden])").length, 2);
    assert.equal(dom.window.document.querySelector("#hr-question-next"), null);
  } finally {
    dom.window.close();
  }
});

test("questionnaire returns every question including unanswered, preserving native input changes", () => {
  const dom = new JSDOM(createChecklistReviewHtml(questionnaire));
  try {
    const { document } = dom.window;
    const react = document.querySelector('[data-hr-choice="react"]');
    const vue = document.querySelector('[data-hr-choice="vue"]');
    const redis = document.querySelector('[data-hr-choice="redis"]');
    vue.click();
    redis.click();
    assert.equal(react.checked, false, "radio group must select only one");
    assert.equal(vue.checked, true);
    const extracted = readChecklistSelections(serializeDocument(document));
    assert.deepEqual(extracted.selectedIds, ["vue", "postgres", "redis"]);
    assert.deepEqual(extracted.answers, [
      { questionId: "frontend", prompt: "Which frontend framework?", type: "single", selectedIds: ["vue"] },
      { questionId: "storage", prompt: "Which data stores?", type: "multiple", selectedIds: ["postgres", "redis"] },
      { questionId: "deploy", prompt: "Where should it deploy?", type: "single", selectedIds: [] },
    ]);
    assert.equal(readChecklistSelections(createChecklistReviewHtml(techStack)).answers, undefined,
      "legacy checklists retain the original output contract");
  } finally {
    dom.window.close();
  }
});

test("questionnaire works through the installed standalone generator and extraction command", async () => {
  const { spawnSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hr-questionnaire-"));
  try {
    const input = path.join(dir, "questionnaire.json");
    const output = path.join(dir, "questionnaire.review.html");
    fs.writeFileSync(input, JSON.stringify(questionnaire));
    const runner = path.resolve("src/checklist-review/artifact.js");
    const make = spawnSync(process.execPath, [runner, input, output, "--no-open"], { encoding: "utf8" });
    assert.equal(make.status, 0, make.stderr);
    const extract = spawnSync(process.execPath, [runner, "--extract", output], { encoding: "utf8" });
    assert.equal(extract.status, 0, extract.stderr);
    const result = JSON.parse(extract.stdout);
    assert.deepEqual(result.answers.map(answer => answer.selectedIds), [["react"], ["postgres"], []]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test("127-choice snapshots retain explicit unchecked values and reject incomplete or stale manifests", async () => {
  const { createChecklistSubmission } = await import("../../src/checklist-review/generator.js");
  const checklist = { title: "Large checklist", groups: [{ id: "all", title: "Options", items: Array.from({ length: 127 }, (_, i) => ({ id: "item-" + i, label: "Item " + i })) }] };
  const html = createChecklistReviewHtml(checklist);
  const dom = new JSDOM(html);
  try {
    for (const i of [0, 64, 126]) dom.window.document.querySelector('[data-hr-choice="item-' + i + '"]').checked = true;
    const snapshot = captureChecklist(dom.window.document);
    const result = createChecklistSubmission(html, snapshot, { reviewId: "test", revision: 1 });
    assert.equal(result.items.length, 127);
    assert.deepEqual(result.selectedIds, ["item-0", "item-64", "item-126"]);
    assert.equal(result.items.filter(item => item.checked === false).length, 124);
    assert.throws(() => createChecklistSubmission(html, { ...snapshot, items: snapshot.items.slice(1) }, { reviewId: "test", revision: 2 }), /Incomplete/);
    assert.throws(() => createChecklistSubmission(html, { ...snapshot, items: [...snapshot.items, snapshot.items[0]] }, { reviewId: "test", revision: 2 }), /duplicate/i);
    const changed = createChecklistReviewHtml({ ...checklist, title: "Changed" });
    assert.throws(() => createChecklistSubmission(changed, snapshot, { reviewId: "test", revision: 2 }), /manifest changed/i);
  } finally { dom.window.close(); }
});

test("legacy feedback extraction never treats absent evidence as unchecked", async () => {
  const { targetKey } = await import("../../src/paths.js");
  const { extractChecklistSubmission } = await import("../../src/checklist-review/generator.js");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hr-legacy-checklist-"));
  const previous = process.env.HUMAN_REVIEW_STATE_DIR;
  process.env.HUMAN_REVIEW_STATE_DIR = root;
  try {
    const file = path.join(root, "legacy.html");
    fs.writeFileSync(file, createChecklistReviewHtml(techStack));
    assert.equal(extractChecklistSubmission(file).submissionStatus, "unsubmitted");
    const key = targetKey(file);
    fs.writeFileSync(path.join(root, "state.json"), JSON.stringify({ pages: {}, batches: { [key]: { batch: { pages: [{
      file, comments: [{ feedback: "Retain comment" }],
      edits: [{ after_html: '<input data-hr-choice="postgres" checked>' }],
    }] } } } }));
    const result = extractChecklistSubmission(file);
    assert.equal(result.submissionStatus, "incomplete");
    assert.equal(result.selectedIds, null);
    assert.deepEqual(result.observedItems, [{ id: "postgres", checked: true }]);
    assert.deepEqual(result.unknownIds, ["react", "vue"]);
    assert.equal(result.comments[0].feedback, "Retain comment");
  } finally {
    if (previous === undefined) delete process.env.HUMAN_REVIEW_STATE_DIR;
    else process.env.HUMAN_REVIEW_STATE_DIR = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});
