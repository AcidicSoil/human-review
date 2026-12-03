import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const skillsRoot = path.join(root, "skills");

const cases = [
  {
    name: "ordinary-review",
    command: "npx -y human-review",
    forbidden: ["human-review-plan.mjs", "human-review-loa.mjs"],
  },
  {
    name: "planning-review",
    command: "human-review-plan.mjs",
    forbidden: ["human-review-loa.mjs"],
  },
  {
    name: "loa-review",
    command: "human-review-loa.mjs",
    forbidden: ["human-review-plan.mjs"],
  },
  {
    name: "checklist-review",
    command: "human-review-checklist.mjs",
    forbidden: ["human-review-plan.mjs", "human-review-loa.mjs"],
  },
  {
    name: "human-review-notepad",
    command: "human-review notes open",
    forbidden: ["human-review-plan.mjs", "human-review-loa.mjs"],
  },
];
for (const entry of cases) {
  test(`${entry.name} is a discoverable Human Review plugin skill`, () => {
    const dir = path.join(skillsRoot, entry.name);
    const skillFile = path.join(dir, "SKILL.md");
    const agentFile = path.join(dir, "agents", "openai.yaml");

    assert.equal(fs.existsSync(skillFile), true, `${entry.name}/SKILL.md is missing`);
    assert.equal(fs.existsSync(agentFile), true, `${entry.name}/agents/openai.yaml is missing`);

    const skill = fs.readFileSync(skillFile, "utf8");
    const agent = fs.readFileSync(agentFile, "utf8");
    assert.match(skill, new RegExp(`^---\\nname: ${entry.name}\\n`, "m"));
    assert.match(skill, /description: Use when /);
    assert.match(skill, new RegExp(entry.command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(skill, /Do not ask the user to run|Run the CLI yourself/);
    for (const forbidden of entry.forbidden) assert.doesNotMatch(skill, new RegExp(forbidden));
    assert.match(agent, /products: \[CHAT, CODEX\]/);
    assert.match(agent, /allow_implicit_invocation: true/);
  });
}

test("README documents plugin plus skill invocation examples", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  for (const entry of cases) assert.match(readme, new RegExp(`Human Review.*${entry.name}`, "i"));
});

test("plugin starter prompts surface every focused review skill", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, ".codex-plugin", "plugin.json"), "utf8"));
  const prompts = manifest.interface.defaultPrompt.join("\n");
  for (const entry of cases) assert.match(prompts, new RegExp(entry.name));
});

test("notepad instructions proactively check unfinished work without permission gates", () => {
  for (const file of [
    path.join(skillsRoot, "human-review-notepad", "SKILL.md"),
    path.join(root, "src", "SKILL.md"),
    path.join(root, "src", "setup.js"),
  ]) {
    const content = fs.readFileSync(file, "utf8");
    assert.match(content, /notes list/);
    assert.match(content, /notes status/);
    assert.match(content, /Inbox-first(?: gate)?, before new project work/i);
    assert.match(content, /notes reports/);
    assert.match(content, /notes inbox/);
    assert.match(content, /notes done/);
    assert.match(content, /open: true/);
    assert.match(content, /opening: true/);
    assert.match(content, /session start|start of .*project session/i);
    assert.match(content, /proactive|check.*(notes|unfinished)/i);
    assert.doesNotMatch(content, /notes list[^\n]*only on request|only run[^\n]*notes list[^\n]*when/i);
    assert.doesNotMatch(content, /do not automatically\s+monitor notes|never process notes\s+automatically/i);
  }
  const skill = fs.readFileSync(path.join(skillsRoot, "human-review-notepad", "SKILL.md"), "utf8");
  for (const command of ["notes add", "notes edit", "notes report", "notes inbox", "notes ack", "notes poll --timeout", "notes done", "notes delete"]) {
    assert.match(skill, new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(skill, /Move all/);
  assert.match(skill, /--scope/);
  assert.match(skill, /delete[^\n]*explicit/i);
  assert.match(skill, /## Proactive maintenance loop/);
  assert.match(skill, /Age triggers review; it never proves/);
  assert.match(skill, /respond substantively in the active user conversation/);
  assert.match(skill, /The Notepad CLI has no outbound reply command/);
  assert.match(skill, /one actionable approval\/decision question/);
  assert.match(skill, /Permanent `notes delete` or \*\*Delete notebook\*\* requires explicit approval/);
});

test("loa-review defaults to the approved prototype catalog contract", () => {
  const skill = fs.readFileSync(path.join(skillsRoot, "loa-review", "SKILL.md"), "utf8");
  assert.match(skill, /Codex.*catalog/i);
  assert.match(skill, /skills:\/\/plugins\/<plugin>\/<skill>/);
  assert.match(skill, /omit.*catalog/i);
  assert.doesNotMatch(skill, /"catalog"\s*:\s*\[\]/);
});

test("Notepad instructions describe the current workspace and explicit artifact and attention actions", () => {
  for (const relative of ["src/SKILL.md", "src/setup.js", "skills/human-review-notepad/SKILL.md"]) {
    const content = fs.readFileSync(path.join(root, relative), "utf8");
    for (const feature of ["Needs you", "Artifacts", "notes attention", "notes attach", "native editor"]) {
      assert.ok(content.includes(feature), relative + " missing " + feature);
    }
    assert.doesNotMatch(content, /Note and Issue Inbox cards start collapsed|Notes and incoming issue reports start collapsed/);
  }
  for (const relative of ["src/SKILL.md", "skills/planning-review/SKILL.md", "skills/loa-review/SKILL.md", "skills/checklist-review/SKILL.md", "skills/ordinary-review/SKILL.md"]) {
    const content = fs.readFileSync(path.join(root, relative), "utf8");
    assert.match(content, /light and dark themes/i);
    assert.doesNotMatch(content, /Avoid plain white\/light review canvases/);
  }
});

test("Notepad group guidance is discoverable and preserves project ownership", () => {
  for (const relative of ["src/SKILL.md", "src/setup.js", "skills/human-review/SKILL.md", "skills/human-review-notepad/SKILL.md"]) {
    const content = fs.readFileSync(path.join(root, relative), "utf8");
    for (const command of ["notes groups", "notes group-create", "notes group-assign", "notes group-rename", "notes group-remove", "--group <group-id>"]) {
      assert.ok(content.includes(command), relative + " missing " + command);
    }
    assert.match(content, /without deleting notes|without deleting them|preserves all notes/);
  }
  const metadata = fs.readFileSync(path.join(skillsRoot, "human-review-notepad", "agents/openai.yaml"), "utf8");
  assert.match(metadata, /project-scoped groups/i);
  const manifest = JSON.parse(fs.readFileSync(path.join(root, ".codex-plugin/plugin.json"), "utf8"));
  assert.match(manifest.interface.capabilities.join(" "), /project-scoped groups/i);
  assert.match(manifest.interface.defaultPrompt.join(" "), /project-scoped groups/i);
});
