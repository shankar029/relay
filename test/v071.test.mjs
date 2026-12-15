import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { classify, blocks, runWithReruns, saveBaselineChecks, loadBaselineChecks, baselineNote, digest } from "../lib/regression.mjs";

test("classify: only new failures block", () => {
  assert.equal(classify({ ok: true }), "pass");
  assert.equal(classify({ ok: false, baseline: { ok: false } }), "preexisting");
  assert.equal(classify({ ok: false, baseline: { ok: true } }), "fail");
  assert.equal(classify({ ok: false }), "fail");
  assert.equal(classify({ ok: false, reruns: [false, true], baseline: { ok: true } }), "flaky-pass");
  assert.deepEqual(["pass", "preexisting", "flaky-pass", "fail"].map(blocks), [false, false, false, true]);
});

test("runWithReruns stops at first pass and does not rerun a pass", async () => {
  let n = 0;
  const flaky = await runWithReruns(async () => ({ ok: ++n === 2 }), 3);
  assert.deepEqual(flaky.again, [true]);
  n = 0;
  const pass = await runWithReruns(async () => { n++; return { ok: true }; }, 3);
  assert.equal(n, 1);
  const bad = await runWithReruns(async () => ({ ok: false }), 2);
  assert.deepEqual(bad.again, [false, false]);
});

test("baseline persists and renders a note naming pre-existing failures", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "rl-"));
  assert.equal(loadBaselineChecks(d), null);
  saveBaselineChecks(d, "abcdef123456", { build: { ok: true, digest: digest("x") }, test: { ok: false, digest: digest("y") } });
  const b = loadBaselineChecks(d);
  assert.match(baselineNote(b), /already failing.*test/);
  assert.match(baselineNote(null), /not recorded/);
  assert.match(baselineNote({ baseSha: "abcdef123456", checks: { build: { ok: true } } }), /all configured checks passed/);
});

test("prompts and agents contain no technology- or provider-specific terms", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (f.endsWith(".md")) files.push(f); } };
  walk(path.join(root, "agents")); walk(path.join(root, "skills"));
  const banned = /\b(npm|pnpm|yarn|husky|playwright|jest|pytest|node_modules|package\.json|az repos|azure devops|gh pr create)\b/i;
  for (const f of files) {
    const hits = fs.readFileSync(f, "utf8").split(/\r?\n/).filter((l) => banned.test(l));
    assert.deepEqual(hits, [], `${path.relative(root, f)} has tech-specific wording`);
  }
});
