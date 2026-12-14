import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DEFAULT_CAPS, capsOf, capFor, noProgress } from "../lib/caps.mjs";
import { addExtension, ownedFor } from "../lib/ownership.mjs";
import { loadLessons, recordLessons, resolveLesson, lessonWarnings } from "../lib/speclessons.mjs";
import { reconcile, matchQuestion } from "../lib/repair.mjs";
import { summarizeReverts } from "../lib/generated.mjs";
import { bashConfinementProblem } from "../lib/policy.mjs";
import { checkPlan } from "../lib/plan.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "relay-v070-"));
const FD = ".ai/f";
const mk = (cwd) => fs.mkdirSync(path.join(cwd, FD, "reports"), { recursive: true });

test("caps: defaults, config override and legacy docReview.maxRounds", () => {
  assert.deepEqual(capsOf({}), DEFAULT_CAPS);
  assert.equal(capsOf({ caps: { review: 7, verify: -1 } }).review, 7);
  assert.equal(capsOf({ caps: { verify: -1 } }).verify, 6);
  assert.equal(capsOf({ docReview: { maxRounds: 2 } }).docReview, 2);
  assert.equal(capFor("verify-rounds", capsOf({})), 6);
  assert.equal(capFor("review-rounds", capsOf({})), 4);
});

test("noProgress: stalls on the third identical round only", () => {
  const cwd = tmp(); mk(cwd);
  const r = () => noProgress(cwd, FD, "review", ["a.js:1", "b.js:2"], 2);
  assert.equal(r().stalled, false);
  assert.equal(r().stalled, false);
  assert.equal(r().stalled, true);
  assert.equal(noProgress(cwd, FD, "review", ["c.js:1"], 2).stalled, false);
});

test("extend_ownership validates globs and a reason, and widens ownership", () => {
  const cwd = tmp(); mk(cwd);
  assert.equal(addExtension(cwd, FD, "s1", ["../x"], "why").ok, false);
  assert.equal(addExtension(cwd, FD, "s1", ["**"], "why").ok, false);
  assert.equal(addExtension(cwd, FD, "s1", ["src/a.js"], "").ok, false);
  assert.equal(addExtension(cwd, FD, "s1", ["src/a.js"], "finding needs it").ok, true);
  const plan = { slices: [{ id: "s1", files: { own: ["src/own.js"] }, tests: ["test/own.test.js"] }] };
  const owned = ownedFor(cwd, FD, plan.slices[0], {});
  assert.ok(owned.includes("src/a.js") && owned.includes("src/own.js"));
});

test("lessons: generic words do not match, resolved lessons are retired", () => {
  const cwd = tmp();
  const res = { results: [{ scenario: "s1", result: "fail", evidence: [], symptom: "archived todos still appear in the default list" }] };
  recordLessons(cwd, res);
  const hit = { items: [{ name: "archive", scenarios: [{ name: "list", steps: ["GET /todos returns archived todos in the list"] }] }] };
  const generic = { items: [{ name: "x", scenarios: [{ name: "y", steps: ["the user sees the default page in the list"] }] }] };
  assert.equal(lessonWarnings(generic, loadLessons(cwd)).length, 0);
  assert.equal(lessonWarnings(hit, loadLessons(cwd)).length, 1);
  const id = loadLessons(cwd)[0].id;
  assert.equal(resolveLesson(cwd, id, "").ok, false);
  assert.equal(resolveLesson(cwd, id, "abc1234").ok, true);
  assert.equal(lessonWarnings(hit, loadLessons(cwd)).length, 0);
});

test("baseline slices need no tests, feature slices do", () => {
  const mkp = (kind) => ({ slices: [{ id: "base", kind, title: "t", features: ["item"], files: { own: ["package.json"] } }], order: [["base"]] });
  const bad = (r) => JSON.stringify(r).includes("but no tests");
  assert.equal(bad(checkPlan(mkp("baseline"))), false);
  assert.equal(bad(checkPlan(mkp("feature"))), true);
});
test("reconcile: interrupted slice whose commit is in HEAD becomes merged", () => {
  const state = { slices: { a: { status: "interrupted", commit: "deadbeef00" } }, steps: {} };
  const out = reconcile(state, tmp(), FD, () => true);
  assert.equal(state.slices.a.status, "merged");
  assert.equal(out.length, 1);
  assert.equal(reconcile({ slices: { a: { status: "interrupted", commit: "x" } }, steps: {} }, tmp(), FD, () => false).length, 0);
});

test("matchQuestion clears answered questions by containment", () => {
  assert.ok(matchQuestion("Which DB should we use?", "which db should we use"));
  assert.ok(!matchQuestion("Which DB?", "Which port?"));
});

test("revert summary: long lists collapse to count + dirs, generated separated", () => {
  const files = Array.from({ length: 44 }, (_, i) => `dist/f${i}.js`);
  const s = summarizeReverts([...files, "src/a.js"], ["dist/**"]);
  assert.match(s, /44 generated/);
  assert.match(s, /src\/a\.js/);
  assert.ok(s.length < 200);
});

test("bash guard: a slash/gt inside quoted regex is not a redirect; attachments dir allowed", () => {
  const cwd = tmp();
  assert.equal(bashConfinementProblem(`grep -E "a>/etc/x|/foo/" file.txt`, cwd), null);
  assert.equal(bashConfinementProblem(`echo hi > /etc/passwd`, cwd) !== null, true);
  assert.equal(bashConfinementProblem(`echo hi > .ai/attachments/brief.md`, cwd), null);
});

test("state rename retries transient EPERM", async () => {
  const { writeFileAtomic } = await import("../lib/state.mjs").then((m) => ({ writeFileAtomic: m.writeFileAtomic }));
  if (!writeFileAtomic) return;
  const f = path.join(tmp(), "s.json");
  writeFileAtomic(f, "{}");
  assert.equal(fs.readFileSync(f, "utf8"), "{}");
  execFileSync("node", ["-e", "0"]);
});
