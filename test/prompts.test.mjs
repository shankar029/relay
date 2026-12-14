import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const walk = (d, out = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git" || e.name === "dist") continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p, out); else if (/\.(md|mjs|ts|json)$/.test(e.name) && e.name !== "package-lock.json") out.push(p);
  }
  return out;
};
const rel = (p) => path.relative(root, p).replace(/\\/g, "/");

test("prompt and doc files have no control characters (swallowed backslash escapes)", () => {
  const bad = [];
  for (const f of [...walk(path.join(root, "agents")), ...walk(path.join(root, "skills")), ...walk(path.join(root, "docs")), path.join(root, "README.md"), path.join(root, "AGENTS.md")]) {
    const t = fs.readFileSync(f, "utf8");
    if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(t)) bad.push(rel(f));
    // a TAB is legal only inside fenced code blocks
    let fence = false;
    for (const l of t.split("\n")) { if (l.startsWith("```")) fence = !fence; if (!fence && l.includes("\t")) { bad.push(`${rel(f)} (tab outside code)`); break; } }
  }
  assert.deepEqual(bad, []);
});

test("known-broken tokens from swallowed escapes never appear", () => {
  const broken = [/(^|[^\w])elay\//, /(^|[^\w`])elay_checks/, /(^|[^f])iles\.own/, /\bests\/ead\b/];
  const hits = [];
  for (const f of [...walk(path.join(root, "agents")), ...walk(path.join(root, "skills")), ...walk(path.join(root, "docs")), path.join(root, "README.md")]) {
    const t = fs.readFileSync(f, "utf8");
    for (const re of broken) if (re.test(t)) hits.push(`${rel(f)} ${re}`);
  }
  assert.deepEqual(hits, []);
});

test("SKILL.md stays short and links every reference file that exists", () => {
  const skill = fs.readFileSync(path.join(root, "skills/relay/SKILL.md"), "utf8");
  assert.ok(skill.split("\n").length < 120, "SKILL.md core must stay short");
  for (const f of fs.readdirSync(path.join(root, "skills/relay/references"))) assert.ok(skill.includes(`references/${f}`), `SKILL.md must link references/${f}`);
});

test("key rules survive the split (core + references)", () => {
  const all = ["SKILL.md", ...fs.readdirSync(path.join(root, "skills/relay/references")).map((f) => `references/${f}`)].map((f) => fs.readFileSync(path.join(root, "skills/relay", f), "utf8")).join("\n");
  const must = ["waive_review", "relay_approval", "holdout/scenarios.json", "satisfactionThreshold", "never name output files", "_quarantine", "interrupted", "lensesWithBlocking", "review-rounds", "spec-rounds", "design-rounds", "docreview", "relay_pr", "/relay-unstick", "/relay-abort", "harness_state action=status", "decisions.md", "concepts.md", "relay/<slug>", "files.own", "Third-party APIs", "lesson_add", "FAILED / MISSING REQUIRED OUTPUTS"];
  const norm = all.replace(/Briefs never name/i, "never name");
  for (const m of must) assert.ok(norm.includes(m) || norm.toLowerCase().includes(m.toLowerCase()), `rule token missing: ${m}`);
});

test("review caps in prompts match the code", async () => {
  const fan = fs.readFileSync(path.join(root, "lib/fanout.mjs"), "utf8");
  assert.match(fan, /FOLLOWUP_AFTER_ROUND\s*=\s*2/);
  const idx = fs.readFileSync(path.join(root, "extensions/harness/index.ts"), "utf8");
  assert.match(idx, /maxRounds: capsOf\(cfg\)\.review/);
  const refs = fs.readFileSync(path.join(root, "skills/relay/references/review-and-pr.md"), "utf8");
  assert.match(refs, /default cap 4/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, "skills/relay/SKILL.md"), "utf8"), /3rd review round/);
});
