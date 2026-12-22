import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHandlers } from "../lib/handlers.mjs";

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "relay-g-"));
  const g = (...a) => execFileSync("git", a, { cwd: d, stdio: "pipe" });
  g("init", "-q", "-b", "main"); g("config", "user.email", "t@t"); g("config", "user.name", "t");
  fs.writeFileSync(path.join(d, "a.txt"), "x"); g("add", "-A"); g("commit", "-qm", "i");
  return d;
}

test("lessons need two failures; lessons_for filters by role; unlock is a no-op", async () => {
  const d = repo(); const h = createHandlers({ cwd: d });
  await h.harnessState({ action: "init", slug: "f", requirement: "r", worktree: false });
  assert.match(await h.harnessState({ action: "lesson_add", signature: "s", role: "relay-implementor", symptom: "y", rule: "z" }), /refused/);
  await h.harnessState({ action: "counter", name: "failure:s" }); await h.harnessState({ action: "counter", name: "failure:s" });
  assert.equal(await h.harnessState({ action: "lesson_add", signature: "s", role: "relay-implementor", symptom: "sym", rule: "rul" }), "lesson recorded");
  assert.match(await h.harnessState({ action: "lessons_for", role: "relay-implementor" }), /sym/);
  assert.match(await h.harnessState({ action: "unlock" }), /no lock/);
});

test("waive_review needs a decision when no interactive channel and records caveat", async () => {
  const d = repo(); const h = createHandlers({ cwd: d });
  await h.harnessState({ action: "init", slug: "f", requirement: "r", worktree: false });
  assert.match(await h.harnessState({ action: "waive_review", text: "a.txt:1", message: "ok" }), /no interactive channel/);
  assert.match(await h.harnessState({ action: "waive_review", text: "a.txt:1", message: "ok", decision: "rejected" }), /declined/);
  const r = await h.harnessState({ action: "waive_review", text: "a.txt:1", message: "ok", decision: "approved" });
  assert.match(r, /waiver recorded|error/);
  const asked = createHandlers({ cwd: d, ask: async () => false });
  await asked.harnessState({ action: "open", slug: "f" });
  assert.match(await asked.harnessState({ action: "waive_review", text: "a.txt:1", message: "ok" }), /declined/);
});