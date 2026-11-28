import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { consolidateReview, readReviewHistory, priorReviewBrief } from "../lib/fanout.mjs";
import { uncitedClaims } from "../lib/gates.mjs";

const schema = JSON.parse(fs.readFileSync(new URL("../schemas/review-lens.schema.json", import.meta.url), "utf8"));

function setup() {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "rv-"));
  fs.mkdirSync(path.join(cwd, "f", "reports"), { recursive: true });
  return cwd;
}
const put = (cwd, findings) => fs.writeFileSync(path.join(cwd, "f", "reports", "review-correctness.json"), JSON.stringify({ lens: "correctness", findings }));
const fnd = (line, severity) => ({ severity, citation: `src/a.js:${line}`, title: `t${line}`, rationale: "r", fix: "f" });

test("review convergence: new major findings from round 3 are follow-ups; blockers and old findings still block", () => {
  const cwd = setup();
  put(cwd, [fnd(1, "major")]);
  assert.equal(consolidateReview(cwd, "f", schema).round, 1);
  put(cwd, [fnd(1, "major"), fnd(2, "major")]);
  const r2 = consolidateReview(cwd, "f", schema);
  assert.equal(r2.round, 2); assert.equal(r2.blocking, 2);
  put(cwd, [fnd(1, "major"), fnd(2, "major"), fnd(3, "major"), fnd(4, "blocker")]);
  const r3 = consolidateReview(cwd, "f", schema);
  assert.equal(r3.round, 3); assert.equal(r3.followUps, 1); assert.equal(r3.blocking, 3);
  assert.match(fs.readFileSync(path.join(cwd, "f", "reports", "review.md"), "utf8"), /FOLLOW-UP/);
  assert.equal(Object.keys(readReviewHistory(cwd, "f").seen).length, 4);
  assert.match(priorReviewBrief(cwd, "f"), /src\/a\.js:3/);
});

test("uncitedClaims flags tallies without an evidence path", () => {
  assert.equal(uncitedClaims("16/16 browser focus checks passed").length, 1);
  assert.equal(uncitedClaims("16/16 checks passed (`.ai/x/evidence/focus.log`)").length, 0);
  assert.equal(uncitedClaims("Adds an endpoint for members").length, 0);
});


import { defaultMaxSubagentCalls, budgetWarning } from "../lib/budget.mjs";
test("budget default scales with repos and warns at 80%", () => {
  assert.equal(defaultMaxSubagentCalls(1), 60);
  assert.equal(defaultMaxSubagentCalls(3), 140);
  assert.equal(budgetWarning({ usage: { subagentCalls: 47, tokens: 0 } }, { maxSubagentCalls: 60 }), null);
  assert.match(budgetWarning({ usage: { subagentCalls: 48, tokens: 0 } }, { maxSubagentCalls: 60 }), /48\/60/);
});
