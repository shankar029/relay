import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { forecastCalls, extendBudget, extraCalls, withExtra } from "../lib/budget.mjs";
import { fillCommand, shq, prConfig } from "../lib/prs.mjs";

test("budget forecast scales with slices and repos", () => {
  assert.equal(forecastCalls({ slices: 1, repos: 1 }), 18);
  assert.equal(forecastCalls({ slices: 15, repos: 2 }), 80);
});

test("extendBudget persists and accumulates", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "bud-"));
  fs.mkdirSync(path.join(d, "reports"));
  assert.equal(extraCalls(d), 0);
  extendBudget(d, 50);
  extendBudget(d, 25);
  assert.equal(extraCalls(d), 75);
  assert.ok(withExtra({ maxSubagentCalls: 100 }, 75));
});

test("pr.command template is shell-quoted per placeholder", () => {
  assert.equal(fillCommand("x --b {branch} --t {title}", { branch: "relay/a", title: "it's" }, false), "x --b 'relay/a' --t 'it'\\''s'");
  assert.equal(shq('a"b', true), '"a""b"');
  const c = prConfig({ pr: { command: " mycli {branch} " } });
  assert.equal(c.command, " mycli {branch} ");
  assert.equal(prConfig({}).command, null);
});

import { testabilityProblems, fixtureBlocked } from "../lib/testability.mjs";
import { validate } from "../lib/jsonschema.mjs";

test("testability gate requires a fixture per scenario", () => {
  const feats = { items: [{ name: "a", scenarios: [{ name: "login-ok" }, { name: "login-bad" }] }] };
  assert.equal(testabilityProblems("# D\n", feats).length, 1);
  assert.match(testabilityProblems("## Testability\nlogin-ok: seeded user fixture\n\n## Risks\n", feats)[0], /login-bad/);
  assert.deepEqual(testabilityProblems("## Testability\nlogin-ok: seeded user\nlogin-bad: seeded user\n", feats), []);
});

test("fixture-blocked is a valid verifier result and only the latest report counts", () => {
  const sc = JSON.parse(fs.readFileSync(new URL("../schemas/verifier-report.schema.json", import.meta.url), "utf8"));
  const rep = { scenarios: [{ item: "a", scenario: "x", result: "fixture-blocked", evidence: [] }], exploratory: [], toolsInstalled: [], blocked: { isBlocked: false } };
  assert.deepEqual(validate(sc, rep), []);
  assert.deepEqual(fixtureBlocked([rep, { scenarios: [{ scenario: "x", result: "pass" }] }]), []);
  assert.deepEqual(fixtureBlocked([rep]), ["x"]);
});

import { failingUnits, unitRerunCommand } from "../lib/regression.mjs";
test("failing units are extracted by configured pattern and rerun template", () => {
  assert.deepEqual(failingUnits("FAIL a.t\nok b.t\nFAIL c.t\nFAIL a.t", "^FAIL (\\S+)"), ["a.t", "c.t"]);
  assert.deepEqual(failingUnits("x", "("), []);
  assert.equal(unitRerunCommand("run {units}", ["a.t", "c.t"], (v) => `'${v}'`), "run 'a.t' 'c.t'");
  assert.equal(unitRerunCommand("run", ["a"]), null);
  assert.equal(unitRerunCommand("run {units}", []), null);
});

import { runWithReruns } from "../lib/regression.mjs";
test("runWithReruns keeps rerun outputs as evidence", async () => {
  let n = 0;
  const res = await runWithReruns(async () => ({ ok: n++ > 0, r: { stdout: `run${n}` } }), 2);
  assert.equal(res.runs.length, 1);
  assert.equal(res.runs[0].r.stdout, "run2");
  assert.deepEqual(res.again, [true]);
});

import { runShell } from "../lib/init.mjs";
test("runShell timeout kills the whole process tree (grandchild too)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kill-"));
  const pidFile = path.join(dir, "pid");
  fs.writeFileSync(path.join(dir, "child.js"), `require("fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(()=>{},1000)`);
  fs.writeFileSync(path.join(dir, "parent.js"), `require("child_process").spawn(process.execPath, [${JSON.stringify(path.join(dir, "child.js"))}], {stdio:"inherit"}); setInterval(()=>{},1000)`);
  const t0 = Date.now();
  const r = await runShell(`node parent.js`, { cwd: dir, timeoutMs: 2500 });
  assert.equal(r.status, null);
  assert.ok(Date.now() - t0 < 15000);
  await new Promise((res) => setTimeout(res, 300));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  assert.throws(() => process.kill(pid, 0));
});