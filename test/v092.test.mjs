import test from "node:test";
import assert from "node:assert/strict";
import { augmentTask } from "../lib/runner-copilot.mjs";

test("augmentTask adds required outputs, lens checklist and schema for lanes", () => {
  const fd = ".ai/x";
  const r = augmentTask({ agent: "relay-reviewer", lane: "tests", task: "review" }, { root: process.cwd(), featureDir: fd });
  assert.match(r, /reports\/review-tests\.json/);
  assert.match(r, /Review lens: tests/);
  assert.match(r, /"findings"/);
  const d = augmentTask({ agent: "relay-doc-reviewer", lane: "spec-critic", task: "t" }, { root: process.cwd(), featureDir: fd });
  assert.match(d, /docreview-spec-critic\.json/);
  assert.match(augmentTask({ agent: "relay-architect", task: "t" }, { root: process.cwd(), featureDir: fd }), /plan\.json/);
});