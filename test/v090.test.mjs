import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createMcpServer } from "../lib/mcp.mjs";
import { createHandlers } from "../lib/handlers.mjs";
import { guardDecision, patchPaths } from "../lib/copilot.mjs";
import { parseStream, createCopilotRunner } from "../lib/runner-copilot.mjs";
import { buildTools } from "../mcp/server.mjs";

const g = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" }).trim();
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "relay-v090-"));
function repo() {
  const d = fs.realpathSync(tmp());
  g(d, "init", "-q"); fs.writeFileSync(path.join(d, "a.txt"), "x"); g(d, "add", "."); g(d, "commit", "-qm", "init");
  return d;
}

test("mcp: initialize, list, call, error mapping", async () => {
  const s = createMcpServer({ name: "t", version: "1", tools: [{ name: "ok", description: "d", inputSchema: { type: "object" }, handler: () => "fine" }, { name: "bad", description: "d", inputSchema: { type: "object" }, handler: () => "error: nope" }] });
  assert.equal((await s.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).result.serverInfo.name, "t");
  assert.equal((await s.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" })).result.tools.length, 2);
  assert.equal((await s.handle({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "bad" } })).result.isError, true);
  assert.equal(await s.handle({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("child mode hides orchestrator-only tools", () => {
  const h = createHandlers({ cwd: repo() });
  const names = buildTools(h).filter((t) => !t.orchestratorOnly && !t.verifierOnly).map((t) => t.name);
  assert.deepEqual(names, ["relay_secret_scan"]);
});

test("handlers: init in a worktree, gated set_phase, pr_record, approval recording", async () => {
  const d = repo();
  const h = createHandlers({ cwd: d });
  const init = await h.harnessState({ action: "init", slug: "feat", requirement: "r" });
  assert.match(init, /worktree/);
  const wt = h.self.root;
  assert.ok(fs.existsSync(path.join(wt, ".ai/feat/state.json")));
  assert.match(await h.harnessState({ action: "status" }), /NEXT/);
  assert.match(await h.harnessState({ action: "set_phase", phase: "design" }), /^error: cannot enter design/);
  assert.match(await h.harnessState({ action: "pr_record", text: "not a url" }), /^error:/);
  assert.match(await h.harnessState({ action: "pr_record", name: "r", text: "https://example.test/pr/1" }), /recorded PR/);
  assert.match(await h.relayApproval({ name: "spec", message: "ok?" }), /^error: no interactive channel/);
  assert.match(await h.relayApproval({ name: "spec", message: "ok?", decision: "approved" }), /cannot verify/);
  assert.equal(JSON.parse(await h.harnessState({ action: "get" })).approvals.spec, "approved");
  // a second handler instance (new process) re-attaches via open
  const h2 = createHandlers({ cwd: d });
  assert.match(await h2.harnessState({ action: "open", slug: "feat" }), /RELAY SITUATION \(feat\)/);
  assert.match(await h.harnessState({ action: "finalize" }), /^error: finalize requires phase=pr/);
});

test("guard: apply_patch paths are parsed and state.json is denied for every session", () => {
  const cwd = repo();
  assert.deepEqual(patchPaths("*** Begin Patch\n*** Add File: a/b.txt\n+x\n*** Update File: c.txt\n*** Move to: d.txt\n*** End Patch"), ["a/b.txt", "c.txt", "d.txt"]);
  const call = (role, toolName, toolArgs, env = {}) => guardDecision({ agentType: role, cwd, toolName, toolArgs }, { RELAY_SLUG: "x", ...env });
  const patch = (p) => `*** Begin Patch\n*** Add File: ${p}\n+hi\n*** End Patch`;
  assert.equal(call("relay-implementor", "apply_patch", patch("src/new.txt")), null);
  assert.match(call("relay-implementor", "apply_patch", patch(".ai/x/state.json")).permissionDecisionReason, /state\.json/);
  assert.match(call("relay", "create", { path: ".ai/x/state.json" }).permissionDecisionReason, /harness_state/);
  assert.match(call(undefined, "edit", { path: ".ai/x/state.json" }).permissionDecisionReason, /harness_state/); // root session, no role
  assert.match(call(undefined, "powershell", { command: "Set-Content .ai/x/state.json '{}'" }).permissionDecisionReason, /harness_state/);
  assert.equal(call(undefined, "powershell", { command: "Get-Content .ai/x/state.json" }), null);
  assert.ok(call("relay-implementor", "apply_patch", patch("lib/other.txt"), { RELAY_OWNED: JSON.stringify(["src/**"]) })); // ownership via inherited env
  assert.equal(call("relay-implementor", "apply_patch", patch("src/ok.txt"), { RELAY_OWNED: JSON.stringify(["src/**"]) }), null);
});

test("guard: push is blocked before phase pr, never forced", () => {
  const cwd = repo();
  fs.mkdirSync(path.join(cwd, ".ai/x"), { recursive: true });
  const setPhase = (phase) => fs.writeFileSync(path.join(cwd, ".ai/x/state.json"), JSON.stringify({ phase }));
  const push = (cmd, role) => guardDecision({ agentType: role, cwd, toolName: "bash", toolArgs: { command: cmd } }, { RELAY_SLUG: "x" });
  setPhase("implement");
  assert.match(push("git push origin relay/x", undefined).permissionDecisionReason, /until phase pr/);
  assert.match(push("git push origin relay/x", "relay").permissionDecisionReason, /until phase pr/);
  setPhase("pr");
  assert.equal(push("git push origin relay/x", "relay"), null);
  assert.match(push("git push --force origin relay/x", "relay").permissionDecisionReason, /force/);
  assert.match(push("git push origin relay/x", "relay-implementor").permissionDecisionReason, /not allowed/);
});

test("parseStream reads output tokens, turns and premium requests", () => {
  const out = [{ type: "assistant.message", data: { outputTokens: 5, model: "m", content: "hi" } }, { type: "assistant.message", data: { outputTokens: 7, content: "done" } }, { type: "session.usage_checkpoint", data: { totalNanoAiu: 9, totalPremiumRequests: 1 } }, { type: "result", exitCode: 0, usage: { premiumRequests: 2 } }].map((e) => JSON.stringify(e)).join("\n");
  assert.deepEqual(parseStream(out), { text: "done", outputTokens: 12, aiu: 9, premium: 2, model: "m", exitCode: 0, turns: 2 });
});

test("runner: two implementors run in parallel in isolated worktrees, ownership is enforced, slices merge", async () => {
  const d = repo();
  const h = createHandlers({ cwd: d });
  await h.harnessState({ action: "init", slug: "par", requirement: "r" });
  const wt = h.self.root; const fd = ".ai/par";
  fs.writeFileSync(path.join(wt, fd, "plan.json"), JSON.stringify({ slices: [{ id: "s1", files: { own: ["one/**"] }, tests: [] }, { id: "s2", files: { own: ["two/**"] }, tests: [] }] }));
  fs.writeFileSync(path.join(wt, fd, "seed.md"), "approved"); fs.mkdirSync(path.join(wt, fd, "holdout"), { recursive: true }); fs.writeFileSync(path.join(wt, fd, "holdout", "h.json"), "{}");
  const fake = path.join(tmp(), "fake.mjs");
  fs.writeFileSync(fake, `import fs from "node:fs"; import path from "node:path";
const task = process.argv[process.argv.indexOf("-p") + 1];
const [dir] = task.split(" ");
fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "f.txt"), process.env.RELAY_ROLE + ":" + process.cwd());
if (dir === "one") fs.writeFileSync("stray.txt", "out of ownership");
const seeded = fs.existsSync(path.join(process.env.RELAY_FEATURE, "seed.md")) && !fs.existsSync(path.join(process.env.RELAY_FEATURE, "holdout"));
fs.mkdirSync(path.join(process.env.RELAY_FEATURE, "reports"), { recursive: true }); fs.writeFileSync(path.join(process.env.RELAY_FEATURE, "reports", "impl-" + dir + ".md"), String(seeded));
await new Promise((r) => setTimeout(r, 400));
console.log(JSON.stringify({ type: "assistant.message", data: { outputTokens: 11, content: "ok" } }));
console.log(JSON.stringify({ type: "result", exitCode: 0, usage: { premiumRequests: 1 } }));`);
  const runner = createCopilotRunner({ bin: process.execPath, binArgs: [fake] });
  const h2 = createHandlers({ cwd: d, runner, env: { RELAY_SLUG: "par", RELAY_ROOT: wt } });
  assert.match(await h2.subagent({ tasks: [{ agent: "relay-implementor", task: "one go", slice: "s1" }, { agent: "relay-implementor", task: "two go", slice: "s2" }] }), /parallel implementors need independent/);
  const t0 = Date.now();
  const out = await h2.subagent({ independent: true, tasks: [{ agent: "relay-implementor", task: "one go", slice: "s1" }, { agent: "relay-implementor", task: "two go", slice: "s2" }] });
  assert.match(out, /relay-implementor:s1: ok; 11 output tokens/);
  assert.match(out, /reverted 1 out-of-ownership/);
  assert.match(out, /merged: s1, s2/);
  assert.ok(fs.existsSync(path.join(wt, "one/f.txt")) && fs.existsSync(path.join(wt, "two/f.txt")));
  assert.ok(!fs.existsSync(path.join(wt, "stray.txt")));
  assert.notEqual(fs.readFileSync(path.join(wt, "one/f.txt"), "utf8"), fs.readFileSync(path.join(wt, "two/f.txt"), "utf8")); // different cwd per worker
  const st = JSON.parse(fs.readFileSync(path.join(wt, fd, "state.json"), "utf8"));
  assert.equal(st.slices.s1.status, "merged"); assert.equal(st.slices.s2.status, "merged"); // recorded so set_phase verify is not blocked
  assert.equal(fs.readFileSync(path.join(wt, fd, "reports", "impl-one.md"), "utf8"), "true"); // slice saw approved artefacts, not holdout; its report came back
  assert.equal(st.usage.tokens, 22); // per-worker tokens recorded in state
  assert.match(await h2.subagent({ agent: "evil", task: "x" }), /relay-\* agent/);
});
