import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { CHECKLIST_CSS } from "../../src/checklist-review/generator.js";
import { LOA_REVIEW_CSS } from "../../src/loa-review/generator.js";
import { REVIEW_CSS } from "../../src/plate-review/generator.js";
import { renderMarkdownPage } from "../../src/review-shared/markdown.js";

test("all owned review surfaces share the approved canonical theme", () => {
  const theme = fs.readFileSync(new URL("../../src/review-shared/review-theme.css", import.meta.url), "utf8");
  assert.match(theme, /--primary: oklch\(0\.50 0\.25 280\)/);
  assert.match(theme, /--primary: oklch\(0\.75 0\.18 280\)/);
  for (const css of [CHECKLIST_CSS, LOA_REVIEW_CSS, REVIEW_CSS, renderMarkdownPage("# Plan", "plan.md")]) {
    assert.ok(css.includes(theme), "standalone artifact embeds the canonical theme");
  }
  for (const file of ["browser-runtime/chrome.css", "notepad/style.css"]) {
    const css = fs.readFileSync(new URL("../../src/" + file, import.meta.url), "utf8");
    assert.match(css, /@import url\("\/review-theme\.css"\)/);
    assert.doesNotMatch(css, /--primary:\s*oklch/);
  }
});
