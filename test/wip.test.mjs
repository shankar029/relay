import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { saveWip, restoreWip, wipRef } from "../lib/gitflow.mjs";

const rd = (p) => fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const g = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();

test("WIP scratch ref: save leaves a clean tree and no stash, restore brings partial work back", () => {
  const wt = fs.mkdtempSync(path.join(os.tmpdir(), "relay-wip-"));
  g(wt, "init", "-q");
  g(wt, "config", "user.email", "t@t"); g(wt, "config", "user.name", "t");
  fs.writeFileSync(path.join(wt, "a.js"), "1\n");
  fs.mkdirSync(path.join(wt, ".ai"));
  fs.writeFileSync(path.join(wt, ".ai", "keep.md"), "artefact\n");
  g(wt, "add", "-A"); g(wt, "commit", "-qm", "base");
  assert.equal(saveWip(wt, "f--s1"), false);
  fs.writeFileSync(path.join(wt, "a.js"), "2\n");
  fs.writeFileSync(path.join(wt, "new.js"), "new\n");
  fs.writeFileSync(path.join(wt, ".ai", "keep.md"), "changed artefact\n");
  assert.equal(saveWip(wt, "f--s1"), true);
  assert.equal(rd(path.join(wt, "a.js")), "1\n");
  assert.ok(!fs.existsSync(path.join(wt, "new.js")));
  assert.equal(rd(path.join(wt, ".ai", "keep.md")), "changed artefact\n");
  assert.equal(g(wt, "stash", "list"), "");
  assert.ok(g(wt, "rev-parse", "--verify", wipRef("f--s1")));
  assert.equal(restoreWip(wt, "f--s1"), true);
  assert.equal(rd(path.join(wt, "a.js")), "2\n");
  assert.equal(rd(path.join(wt, "new.js")), "new\n");
  assert.equal(restoreWip(wt, "f--s1"), false);
});
