import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHandlers } from "../lib/handlers.mjs";
import { buildTools } from "../mcp/server.mjs";

const g = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" }).trim();
function repo() {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "relay-v091-")));
  g(d, "init", "-q"); fs.writeFileSync(path.join(d, "a.txt"), "x"); g(d, "add", "."); g(d, "commit", "-qm", "init");
  return d;
}

test("init accepts text as the requirement; new actions are exposed over MCP", async () => {
  const h = createHandlers({ cwd: repo() });
  assert.match(await h.harnessState({ action: "init", slug: "f", text: "do it" }), /initialised/);
  const names = buildTools(h).map((t) => t.name);
  assert.ok(names.includes("relay_pr"));
  const desc = buildTools(h).find((t) => t.name === "harness_state").description;
  for (const a of ["pr_draft", "docreview_consolidate", "verify_fix", "extend_ownership", "repair"]) assert.ok(desc.includes(a), a);
});

test("doc-review, repair, review and pr_draft actions run on the host-neutral handlers", async () => {
  const h = createHandlers({ cwd: repo() });
  await h.harnessState({ action: "init", slug: "f", requirement: "r" });
  const lanes = JSON.parse(await h.harnessState({ action: "docreview_lenses", name: "spec" }));
  assert.ok(lanes.enabled && lanes.lanes.length > 0);
  assert.match(await h.harnessState({ action: "docreview_lenses", name: "nope" }), /^error: name must be spec or design/);
  assert.match(await h.harnessState({ action: "docreview_close", name: "spec", status: "skip", text: "x" }), /^error: skipping/);
  assert.match(await h.harnessState({ action: "repair" }), /nothing to repair/);
  assert.ok(JSON.parse(await h.harnessState({ action: "review_lenses" })).maxRounds >= 1);
  assert.match(await h.harnessState({ action: "pr_draft", text: "s" }), /^error: cannot draft PR/);
});

test("relay_pr: refused before finalize, and opening needs a recorded user approval", async () => {
  const h = createHandlers({ cwd: repo() });
  await h.harnessState({ action: "init", slug: "f", requirement: "r" });
  assert.match(await h.relayPr({ action: "plan" }), /^error: relay_pr runs after finalize/);
  // force phase=done directly in state to exercise the confirmation gate
  const f = path.join(h.self.root, ".ai/f/state.json");
  const st = JSON.parse(fs.readFileSync(f, "utf8")); st.phase = "done"; fs.writeFileSync(f, JSON.stringify(st));
  fs.writeFileSync(path.join(h.self.root, ".ai/f/pr.md"), "# T\n");
  assert.match(await h.relayPr({ action: "plan" }), /relay\/f/);
  assert.match(await h.relayPr({ action: "open" }), /^error: not confirmed/);
  let asked = 0;
  const h2 = createHandlers({ cwd: h.self.root, env: { RELAY_SLUG: "f", RELAY_ROOT: h.self.root }, ask: async () => { asked++; return false; } });
  assert.match(await h2.relayPr({ action: "open" }), /declined by the user/);
  assert.equal(asked, 1);
});

test("artifact with text writes only orchestrator-owned files, creating the feature dir", async () => {
  const d = repo(); const h = createHandlers({ cwd: d });
  await h.harnessState({ action: "init", slug: "f", requirement: "r" });
  assert.match(await h.harnessState({ action: "artifact", path: "requirement.md", text: "hello" }), /recorded/);
  assert.match(await h.harnessState({ action: "artifact", path: "spec.md", text: "no" }), /^error: artifact text may only write/);
});

test("relay_set_passes: verifier-only over MCP; passes=true needs non-empty evidence", async () => {
  const { toolsFor } = await import("../mcp/server.mjs");
  const d = repo(); const h = createHandlers({ cwd: d });
  const names = (env) => toolsFor(h, env).map((t) => t.name);
  assert.ok(!names({}).includes("relay_set_passes"));
  assert.ok(!names({ RELAY_CHILD: "1", RELAY_ROLE: "relay-implementor" }).includes("relay_set_passes"));
  assert.ok(names({ RELAY_CHILD: "1", RELAY_ROLE: "relay-verifier" }).includes("relay_set_passes"));
  assert.ok(!names({ RELAY_CHILD: "1", RELAY_ROLE: "relay-verifier" }).includes("harness_state"));
  await h.harnessState({ action: "init", slug: "f", requirement: "r" });
  const fd = path.join(h.self.root, ".ai/f");
  fs.mkdirSync(path.join(fd, "evidence"), { recursive: true });
  fs.writeFileSync(path.join(fd, "features.json"), JSON.stringify({ items: [{ name: "i", title: "T", description: "D", passes: false, scenarios: [{ name: "s", steps: ["x"], passes: false, evidence: [] }] }] }));
  assert.match(await h.setPasses({ item: "i", scenario: "s", passes: true, evidence: [".ai/f/evidence/e.log"] }), /^refused/);
  fs.writeFileSync(path.join(fd, "evidence", "e.log"), "ran ok");
  assert.match(await h.setPasses({ item: "i", scenario: "s", passes: true, evidence: [".ai/f/evidence/e.log"] }), /passes=true; item passes=true/);
  assert.match(await h.setPasses({ item: "i", scenario: "zz", passes: true }), /^error: unknown/);
});

test("installed verifier agent lists relay/relay_set_passes", async () => {
  const { toCopilot } = await import("../lib/copilot.mjs");
  const out = toCopilot(fs.readFileSync(new URL("../agents/relay-verifier.md", import.meta.url), "utf8"), {});
  assert.match(out, /"relay\/relay_set_passes"/);
});
