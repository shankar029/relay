#!/usr/bin/env node
// Relay MCP server (stdio): exposes the host-neutral gate tools to any MCP host (GitHub Copilot CLI/App, ...).
// Orchestrator mode (default) exposes everything; child mode (RELAY_CHILD=1) exposes only read-only helpers.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createMcpServer } from "../lib/mcp.mjs";
import { createHandlers, RELAY_HOME } from "../lib/handlers.mjs";
import { createCopilotRunner } from "../lib/runner-copilot.mjs";

export function buildTools(h) {
  const str = { type: "string" };
  return [
    {
      name: "harness_state", description: "Relay state machine and gates. Actions: init, open, repair, get, status, set_phase, step, counter, checks, question, answer, artifact (path=existing file to record its hash; or path=requirement.md|decisions.md|lessons.md plus text to write that orchestrator-owned file), pr_draft (text=summary, name=title, symptom=caveats one per line), finalize (after pr_draft), pr_record (name=repo key, text=url), budget_forecast, budget_extend, merge_research, review_lenses, consolidate_review (text=lenses csv), verify_fix, extend_ownership (text=JSON {slice,globs,reason}), lesson_resolve, waive_review (text=citation, message=reason, decision after asking the user), lesson_add (signature, role, symptom, rule), lessons_for (role), unlock, docreview_lenses|docreview_consolidate|docreview_resolve|docreview_close (name=spec|design). Only the orchestrator may call it; state.json is never written any other way.",
      inputSchema: { type: "object", properties: { action: str, slug: str, requirement: str, base: str, worktree: { type: "boolean" }, phase: str, name: str, agent: str, status: str, cap: { type: "number" }, text: str, path: str, count: { type: "number" }, commands: { type: "object" }, commit: str, symptom: str, message: str, decision: str, role: str, rule: str, signature: str }, required: ["action"] },
      handler: (a) => h.harnessState(a), orchestratorOnly: true,
    },
    {
      name: "relay_approval", description: "Gate approval by the human. Ask the user first with your ask tool, then record their answer with decision=approved|rejected.",
      inputSchema: { type: "object", properties: { name: str, message: str, decision: { type: "string", enum: ["approved", "rejected"] } }, required: ["name", "message"] }, handler: (a) => h.relayApproval(a), orchestratorOnly: true,
    },
    {
      name: "relay_pr", description: "After finalize: push relay/<slug> (never forced, only that branch) and open the PR from pr.md. action=plan (read-only) or open. Open needs the user's confirmation: ask them, record relay_approval name=pr decision=approved, then call open.",
      inputSchema: { type: "object", properties: { action: { type: "string", enum: ["plan", "open"] } }, required: ["action"] }, handler: (a) => h.relayPr(a), orchestratorOnly: true,
    },
    {
      name: "relay_checks", description: "Run the repo's configured checks, compare with the baseline, auto-rerun failures in isolation, and record results at HEAD.",
      inputSchema: { type: "object", properties: { only: { type: "array", items: str }, baseline: { type: "boolean" } } }, handler: (a) => h.relayChecks(a), orchestratorOnly: true,
    },
    {
      name: "relay_set_passes", description: "Verifier only. Record a scenario result in features.json; passes=true needs existing non-empty evidence files under the feature's evidence/ dir (paths relative to the repo root).",
      inputSchema: { type: "object", properties: { item: str, scenario: str, passes: { type: "boolean" }, evidence: { type: "array", items: str } }, required: ["item", "scenario", "passes"] }, handler: (a) => h.setPasses(a), verifierOnly: true,
    },    {
      name: "relay_secret_scan", description: "Scan the feature diff (or given text) for secrets.",
      inputSchema: { type: "object", properties: { text: str } }, handler: (a) => h.secretScan(a),
    },
    {
      name: "relay_subagent", description: "Run relay-* worker agents (each in its own process; implementors in their own slice worktree). params: agent, task, slice, lane (research topic / review lens / doc-review lane: the harness adds the required output file, checklist and schema), fixPass or tasks[{agent,task,slice,lane}], independent.",
      inputSchema: { type: "object", properties: { agent: str, task: str, slice: str, lane: str, fixPass: { type: "boolean" }, independent: { type: "boolean" }, tasks: { type: "array", items: { type: "object" } } } },
      handler: (a) => h.subagent(a), orchestratorOnly: true,
    },
  ];
}

/** Tools exposed to this process: orchestrator-only ones are hidden from children; relay_set_passes only to the verifier. */
export function toolsFor(h, env) {
  const child = env.RELAY_CHILD === "1";
  return buildTools(h).filter((t) => (t.verifierOnly ? child && env.RELAY_ROLE === "relay-verifier" : !(child && t.orchestratorOnly))).map(({ orchestratorOnly, verifierOnly, ...t }) => t);
}

export function main(env = process.env) {
  const cwd = env.RELAY_ROOT || process.cwd();
  const guardScript = path.join(RELAY_HOME, "scripts", "copilot-guard.mjs");
  const h = createHandlers({ cwd, env, runner: createCopilotRunner({ guardScript }), ask: null });
  const child = env.RELAY_CHILD === "1";
  const tools = buildTools(h).filter((t) => (t.verifierOnly ? child && env.RELAY_ROLE === "relay-verifier" : !(child && t.orchestratorOnly))).map(({ orchestratorOnly, verifierOnly, ...t }) => t);
  const version = JSON.parse(fs.readFileSync(path.join(RELAY_HOME, "package.json"), "utf8")).version;
  createMcpServer({ name: "relay", version, tools }).serve();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
