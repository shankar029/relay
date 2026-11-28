import { test } from "node:test";
import assert from "node:assert/strict";
import { stallConfig, stallState, STALL_DEFAULTS } from "../lib/stall.mjs";
import { renderBottom } from "../lib/status.mjs";

const MIN = 60000;
const B = 1000 * MIN;

test("stallConfig: defaults, overrides, kill never below warn, 0 disables", () => {
  assert.deepEqual(stallConfig({}), STALL_DEFAULTS);
  assert.equal(stallConfig({ stall: { warnMinutes: 5, killMinutes: 2 } }).killMinutes, 5);
  assert.equal(stallConfig({ stall: { killMinutes: 0 } }).killMinutes, 0);
  assert.equal(stallConfig({ stall: { warnMinutes: "x" } }).warnMinutes, STALL_DEFAULTS.warnMinutes);
});

test("stallState: ok -> idle -> kill by inactivity; overtime only warns", () => {
  const cfg = stallConfig({});
  const j = { startedAt: B, lastActivity: B };
  assert.equal(stallState(j, B + 5 * MIN, cfg).state, "ok");
  assert.equal(stallState(j, B + 16 * MIN, cfg).state, "idle");
  assert.equal(stallState(j, B + 31 * MIN, cfg).state, "kill");
  const active = { startedAt: B, lastActivity: B + 99 * MIN };
  const s = stallState(active, B + 100 * MIN, cfg);
  assert.equal(s.state, "overtime");
  assert.match(s.label, /100m/);
  assert.equal(stallState(j, B + 500 * MIN, { warnMinutes: 0, killMinutes: 0, maxMinutes: 0 }).state, "ok");
});

test("status UI shows the stalled marker on running workers", () => {
  const snap = { phase: "implement", now: 1e6, children: [{ label: "slice a", status: "running", job: { startedAt: 0, stalled: "idle 17m" } }], running: 1, pendingApproval: [], usage: { tokens: 0, calls: 0 } };
  assert.match(renderBottom(snap, 120).join("\n"), /⚠ idle 17m/);
});
