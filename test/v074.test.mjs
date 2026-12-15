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
