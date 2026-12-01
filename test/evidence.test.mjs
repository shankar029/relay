import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { featureProblems, evidenceWarnings } from "../lib/gates.mjs";

const mk = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "ev-"));
  fs.mkdirSync(path.join(d, ".ai/f/evidence"), { recursive: true });
  return d;
};
const feats = (ev) => ({ items: [{ name: "Login", scenarios: [{ name: "bad-password", passes: true, evidence: ev }] }] });

test("trivial evidence (<20 bytes) is rejected", () => {
  const d = mk();
  fs.writeFileSync(path.join(d, ".ai/f/evidence/a.txt"), "ok");
  assert.match(featureProblems(d, ".ai/f", feats([".ai/f/evidence/a.txt"]))[0], /trivial/);
});

test("evidence that never names the scenario, or is older than the code, is flagged", () => {
  const d = mk();
  const f = path.join(d, ".ai/f/evidence/run.log");
  fs.writeFileSync(f, "something unrelated happened here, long enough to pass");
  const w = evidenceWarnings(d, ".ai/f", feats([".ai/f/evidence/run.log"]), Date.now() + 60_000);
  assert.equal(w.length, 2);
  fs.writeFileSync(f, "scenario bad-password: POST /login -> 401 as expected");
  assert.deepEqual(evidenceWarnings(d, ".ai/f", feats([".ai/f/evidence/run.log"]), 0), []);
});
