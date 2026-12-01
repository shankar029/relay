import { test } from "node:test";
import assert from "node:assert/strict";
import { orchConfig, orchDecision, reinjectPrompt } from "../lib/orchwatch.mjs";

const c = orchConfig({ orchestrator: { warnMinutes: 1, abortMinutes: 2, modelIdleMinutes: 3, maxRetries: 1 } });
const base = { now: 1_000_000, busy: true, lastProgress: 1_000_000, toolsRunning: 0, wakeAt: 0, retries: 0 };

test("defaults", () => {
  assert.equal(orchConfig({}).warnMs, 120_000);
  assert.equal(orchConfig(null).maxRetries, 2);
});
test("healthy turn is ok", () => assert.equal(orchDecision(base, c).action, "ok"));
test("pending wake warns then aborts", () => {
  const w = { ...base, wakeAt: base.now - 70_000, lastProgress: base.now - 70_000 };
  assert.equal(orchDecision(w, c).action, "warn");
  assert.equal(orchDecision({ ...w, wakeAt: base.now - 130_000, lastProgress: base.now - 130_000 }, c).action, "abort");
});
test("progress after wake suppresses warning", () => {
  assert.equal(orchDecision({ ...base, wakeAt: base.now - 130_000, lastProgress: base.now - 5_000 }, c).action, "ok");
});
test("hung model call aborts; running tool does not count", () => {
  const h = { ...base, lastProgress: base.now - 200_000 };
  assert.equal(orchDecision(h, c).action, "abort");
  assert.equal(orchDecision({ ...h, toolsRunning: 1 }, c).action, "ok");
  assert.equal(orchDecision({ ...h, busy: false }, c).action, "ok");
});
test("retries are bounded then escalate", () => {
  assert.equal(orchDecision({ ...base, lastProgress: base.now - 200_000, retries: 1 }, c).action, "escalate");
});
test("reinject prompt points at disk state", () => {
  assert.match(reinjectPrompt("feat", "repo-scout"), /harness_state open \(slug feat\)/);
});
