import { test } from "node:test";
import assert from "node:assert/strict";
import { situation } from "../lib/situation.mjs";

const base = (o = {}) => ({ slug: "f", phase: "implement", steps: {}, counters: {}, approvals: {}, artifacts: {}, checks: {}, slices: {}, pendingQuestions: [], ...o });
const NOW = 1_000_000;
const run = (state, extra = {}) => situation({ state, now: NOW, next: { phase: "verify", problems: [] }, ...extra });

test("paused run never launches anything", () => {
  const s = run(base({ paused: { reason: "x" } }), { jobs: [] });
  assert.equal(s.next.kind, "wait");
  assert.match(s.text, /PAUSED/);
});

test("running batch => wait and report elapsed", () => {
  const s = run(base(), { batches: [{ id: "b1", desc: "impl s1", startedAt: NOW - 90_000 }] });
  assert.equal(s.next.kind, "wait");
  assert.match(s.text, /b1 90s/);
});

test("unconsumed worker result is consumed before anything else", () => {
  const s = run(base(), { wake: "relay-implementor s1" });
  assert.equal(s.next.kind, "consume");
  assert.match(s.text, /UNCONSUMED/);
});

test("interrupted step is re-run", () => {
  const s = run(base({ steps: { "impl-s1": { status: "interrupted" } } }));
  assert.equal(s.next.kind, "rerun");
});

test("pending slices are delegated, failed ones re-delegated", () => {
  const plan = { slices: [{ id: "s1" }, { id: "s2" }] };
  let s = run(base({ slices: { s1: { status: "merged" } } }), { plan });
  assert.equal(s.next.kind, "delegate");
  assert.match(s.next.text, /s2/);
  s = run(base({ slices: { s1: { status: "merged" }, s2: { status: "failed" } } }), { plan });
  assert.equal(s.next.kind, "redelegate");
});

test("all slices merged and gate open => advance", () => {
  const plan = { slices: [{ id: "s1" }] };
  const s = run(base({ slices: { s1: { status: "merged" } } }), { plan });
  assert.equal(s.next.kind, "advance");
  assert.match(s.next.text, /set_phase verify/);
});

test("gate blockers surface and block advance", () => {
  const s = run(base({ phase: "verify" }), { next: { phase: "review", problems: ["scenario login has no evidence"] } });
  assert.equal(s.next.kind, "work");
  assert.match(s.text, /BLOCKED: scenario login/);
});

test("pending human approval waits when gated, approves when autonomous", () => {
  const st = base({ phase: "spec-approval", approvals: { spec: "pending" } });
  assert.equal(run(st).next.kind, "wait-human");
  assert.equal(run(st, { autonomy: "autonomous" }).next.kind, "approve");
});

test("exhausted loop cap escalates", () => {
  const s = run(base({ counters: { "review-rounds": { count: 2, cap: 2 } } }));
  assert.equal(s.next.kind, "escalate");
  assert.match(s.text, /review-rounds 2\/2/);
});

test("stalled worker is flagged", () => {
  const s = run(base(), { jobs: [{ status: "running", label: "impl s1", phase: "implement", startedAt: NOW - 600_000, stalled: "no output 10m" }] });
  assert.equal(s.next.kind, "decide-stall");
  assert.deepEqual(s.stalled, ["impl s1"]);
});

test("pending question goes to the human; done phase with PRs idles", () => {
  assert.equal(run(base({ phase: "spec", pendingQuestions: ["which db?"] })).next.kind, "ask-human");
  const s = situation({ state: base({ phase: "done" }), now: NOW, next: null, prsOpen: true });
  assert.equal(s.next.kind, "idle");
});

test("snapshot is deterministic and compact", () => {
  const st = base({ slices: { s1: { status: "pending" } } });
  const plan = { slices: [{ id: "s1" }] };
  assert.equal(run(st, { plan }).text, run(st, { plan }).text);
  assert.ok(run(st, { plan }).text.length < 1200);
});
