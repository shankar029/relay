import test from "node:test";
import assert from "node:assert/strict";
import { detectOrca, notifyConfig, planNotify, notify } from "../lib/notify.mjs";

const ev = { kind: "approval", title: "Approve spec?", message: "read spec.md", slug: "f1", cwd: "/w/f1" };

test("detects Orca from documented env only", () => {
  assert.equal(detectOrca({}).inside, false);
  assert.equal(detectOrca({ ORCA_TERMINAL_HANDLE: "h" }).inside, true);
  assert.deepEqual(detectOrca({ ORCA_CLI_COMMAND: "orca-dev" }), { inside: true, cli: "orca-dev" });
});

test("auto routes to orca only inside Orca", () => {
  assert.equal(planNotify(ev, {}, {}, false).route, "none");
  const p = planNotify(ev, {}, { ORCA_TERMINAL_HANDLE: "h" }, false);
  assert.equal(p.route, "orca");
  assert.match(p.command, /^orca worktree set --worktree 'path:\/w\/f1' --unread --comment '.*Approve spec/);
});

test("off and disabled events route nowhere; forced orca works outside", () => {
  assert.equal(planNotify(ev, { notify: { adapter: "off" } }, { ORCA_TERMINAL_HANDLE: "h" }).route, "none");
  assert.equal(planNotify(ev, { notify: { events: ["pr"] } }, { ORCA_TERMINAL_HANDLE: "h" }).route, "none");
  assert.equal(planNotify(ev, { notify: { adapter: "orca" } }, {}, false).route, "orca");
});

test("generic command template is shell-quoted and wins", () => {
  const p = planNotify({ ...ev, message: "it's" }, { notify: { command: "ping {event} {message}" } }, {}, false);
  assert.equal(p.route, "command");
  assert.equal(p.command, "ping 'approval' 'it'\\''s'");
});

test("failure and no-route both call fallback; never throws or blocks", () => {
  const seen = [];
  notify(ev, { config: {}, env: {}, fallback: (r) => seen.push(r) });
  assert.equal(seen.length, 1);
  notify(ev, { config: { notify: { adapter: "orca" } }, env: {}, run: (c, t, done) => done(false, "exit 1"), fallback: (r) => seen.push(r) });
  assert.match(seen[1], /orca failed/);
  notify(ev, { config: { notify: { adapter: "orca" } }, env: {}, run: () => { throw new Error("boom"); }, fallback: (r) => seen.push(r) });
  assert.match(seen[2], /boom/);
  notify(ev, { config: { notify: { adapter: "orca" } }, env: {}, run: (c, t, done) => done(true, "exit 0"), fallback: (r) => seen.push(r) });
  assert.equal(seen.length, 3);
  assert.equal(notifyConfig({ notify: { adapter: "x" } }).adapter, "auto");
});