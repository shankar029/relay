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
      name: "harness_state", description: "Relay state machine and gates. Actions: init, open, get, status, set_phase, step, counter, checks, question, answer, artifact, pr_record, budget_forecast, budget_extend, finalize. Only the orchestrator may call it; state.json is never written any other way.",
      inputSchema: { type: "object", properties: { action: str, slug: str, requirement: str, base: str, worktree: { type: "boolean" }, phase: str, name: str, agent: str, status: str, cap: { type: "number" }, text: str, path: str, count: { type: "number" }, commands: { type: "object" } }, required: ["action"] },
      handler: (a) => h.harnessState(a), orchestratorOnly: true,
    },
    {
      name: "relay_approval", description: "Gate approval by the human. Ask the user first with your ask tool, then record their answer with decision=approved|rejected.",
      inputSchema: { type: "object", properties: { name: str, message: str, decision: { type: "string", enum: ["approved", "rejected"] } }, required: ["name", "message"] }, handler: (a) => h.relayApproval(a), orchestratorOnly: true,
    },
    {
      name: "relay_checks", description: "Run the repo's configured checks, compare with the baseline, auto-rerun failures in isolation, and record results at HEAD.",
      inputSchema: { type: "object", properties: { only: { type: "array", items: str }, baseline: { type: "boolean" } } }, handler: (a) => h.relayChecks(a), orchestratorOnly: true,
    },
    {
      name: "relay_secret_scan", description: "Scan the feature diff (or given text) for secrets.",
      inputSchema: { type: "object", properties: { text: str } }, handler: (a) => h.secretScan(a),
    },
    {
      name: "relay_subagent", description: "Run relay-* worker agents (each in its own process; implementors in their own slice worktree). params: agent, task, slice, fixPass or tasks[{agent,task,slice}], independent.",
      inputSchema: { type: "object", properties: { agent: str, task: str, slice: str, fixPass: { type: "boolean" }, independent: { type: "boolean" }, tasks: { type: "array", items: { type: "object" } } } },
      handler: (a) => h.subagent(a), orchestratorOnly: true,
    },
  ];
}

export function main(env = process.env) {
  const cwd = env.RELAY_ROOT || process.cwd();
  const guardScript = path.join(RELAY_HOME, "scripts", "copilot-guard.mjs");
  const h = createHandlers({ cwd, env, runner: createCopilotRunner({ guardScript }), ask: null });
  const child = env.RELAY_CHILD === "1";
  const tools = buildTools(h).filter((t) => !(child && t.orchestratorOnly)).map(({ orchestratorOnly, ...t }) => t);
  const version = JSON.parse(fs.readFileSync(path.join(RELAY_HOME, "package.json"), "utf8")).version;
  createMcpServer({ name: "relay", version, tools }).serve();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
