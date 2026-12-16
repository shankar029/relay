import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { consolidateReview, resolveFindings, readReviewHistory } from "../lib/fanout.mjs";

const lensSchema = JSON.parse(fs.readFileSync(new URL("../schemas/review-lens.schema.json", import.meta.url), "utf8"));

test("verify_fix: resolved findings clear blocking and do not consume a review round", () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "vf-"));
  const g = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" }).trim();
  g("init", "-q"); fs.mkdirSync(path.join(cwd, "src")); fs.writeFileSync(path.join(cwd, "src/a.js"), "1\n"); g("add", "."); g("commit", "-qm", "i");
  const fd = ".ai/x"; fs.mkdirSync(path.join(cwd, fd, "reports"), { recursive: true });
  fs.writeFileSync(path.join(cwd, fd, "reports/review-correctness.json"), JSON.stringify({ lens: "correctness", findings: [{ severity: "blocker", citation: "src/a.js:3", title: "t", rationale: "r", fix: "f" }] }));
  assert.equal(consolidateReview(cwd, fd, lensSchema).blocking, 1);
  fs.writeFileSync(path.join(cwd, "src/a.js"), "2\n"); g("commit", "-qam", "fix");
  assert.equal(resolveFindings(cwd, fd, [{ citation: "src/a.js:3", commit: g("rev-parse", "--short", "HEAD") }]).ok, true);
  const c = consolidateReview(cwd, fd, lensSchema, null, { free: true });
  assert.equal(c.blocking, 0); assert.equal(c.verdict, "approve");
  assert.equal(readReviewHistory(cwd, fd).rounds, 1);
});

test("applyInitConfig: detect:false drops built-ins; detectors and checks are config-declared", async () => {
  const { applyInitConfig } = await import("../lib/init.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ic-")); fs.writeFileSync(path.join(dir, "BUILD.x"), "");
  const d = { stacks: ["go"], packageManager: "pm", testFrameworks: ["t"], checks: { test: "go test" } };
  assert.deepEqual(applyInitConfig(d, dir, { detect: false }).stacks, []);
  const o = applyInitConfig(d, dir, { detect: false, detectors: [{ file: "BUILD.x", stack: "custom", checks: { test: "make t" } }, { file: "missing", stack: "no" }], checks: { lint: "make l" } });
  assert.deepEqual(o.stacks, ["custom"]); assert.deepEqual(o.checks, { test: "make t", lint: "make l" });
  assert.equal(applyInitConfig(d, dir, {}).checks.test, "go test");
});
