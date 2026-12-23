# Copilot port: plan and mapping

Status (0.9.0): plan steps 1-5 are done for the single-repo flow: `lib/handlers.mjs` (host-neutral gates), `mcp/server.mjs` + `lib/mcp.mjs` (stdio MCP), the `preToolUse` guard (`lib/copilot.mjs`), `lib/runner-copilot.mjs` (workers as `copilot -p` processes, implementors in slice worktrees, ownership revert, merge, usage), and installer packaging (agents, skill, hook, runtime, MCP config). Step 6 (full live medium-feature run) is NOT done; only spikes were run (see README "Verified vs unverified"). pi keeps its own fuller implementation in `extensions/harness/`; it is not migrated onto `handlers.mjs`, and there is no config `host` selector yet. Not ported: watchdogs, stall kill, notifications, multi-repo workspaces, doc-review and lens state, lesson/ownership-extension actions, `relay_pr`.

Launch the orchestrator with `copilot --agent relay` (or select the relay agent in the App). Since 0.10.1 the hook infers the orchestrator role for a non-worker session in a directory with a Relay feature; `RELAY_ROLE=relay` still forces it. Before the first `init` only the universal rules (state.json, holdout, push gate) apply. Approvals are recorded by the orchestrator after it asks the user (`relay_approval decision=`); the host cannot verify who answered.

The sections below are the original plan, kept for reference.

**Enforced on Copilot** (by `scripts/copilot-guard.mjs` / `lib/copilot.mjs`, fail-closed): per-role write guards, holdout read blocks, and the relay-doc-reviewer read/spawn restrictions the hook can see in a tool call.
**Instruction-only on Copilot** (no code stops a violation): phase gates (`set_phase`), the required-checks and evidence gates (including the evidence audit), counters and loop caps, approvals (`relay_approval`), the situation snapshot and orchestrator watchdog, stall detection and budgets, ownership revert, PR text lint and `relay_pr`. The MCP-server option below remains the route to full parity and is not built. Original plan follows.


Goal: run Relay under GitHub Copilot (CLI / app) in addition to pi, keeping `lib/*.mjs`, `schemas/`, `agents/*.md`, `skills/relay/` as the single source of truth. Only the thin host adapter (`extensions/harness/`) is pi-specific.

## Concept mapping

| Relay concept | pi (today) | Copilot (target) |
|---|---|---|
| Orchestrator skill | `skills/relay/SKILL.md` (agentskills.io) | Same SKILL.md as a Copilot skill; Copilot agent skills follow the same format |
| Specialist agents | `agents/relay-*.md`, run as child pi processes via `relay_subagent` (`run.ts`) | Custom agents (`.github/agents/*.agent.md` / plugin agents) or the `task` sub-agent tool; frontmatter `tools`/`tier` map to Copilot tool allow-lists and a model |
| Tier -> model | `relay.config.json` `tiers` to `provider/model` | Same tiers; Copilot model IDs (e.g. `claude-sonnet-5.5`, `gpt-6.1-sol`) in config; per-agent `model` where the host supports it |
| Custom tools (`harness_state`, `relay_checks`, `relay_approval`, `relay_secret_scan`, `relay_set_passes`, `relay_subagent`) | `pi.registerTool` | An MCP server (stdio) exposing the same tools; handlers call `lib/*.mjs` unchanged |
| Write/read guards (ownership, holdout, README) | `pi.on("tool_call")` blocking hook | Copilot `preToolUse` hooks (hooks config) calling a `lib/policy.mjs` CLI wrapper that exits non-zero to deny; plus git-diff ownership revert (already host-neutral) |
| Parallel fan-out | `relay_subagent` parallel mode, one process per task | Parallel `task` sub-agents, or the MCP tool spawning `copilot -p` children with the same env contract (`RELAY_CHILD`, `RELAY_ROLE`, `RELAY_OWNED`) |
| Approvals | `ctx.ui.confirm` / driver stdin | `ask_user` / MCP elicitation; `autonomy` config unchanged |
| Usage/budget | `message_end` usage in `run.ts` | Copilot session usage events or child process JSON output; same `lib/budget.mjs` |
| Status command | `pi.registerCommand("relay-status")` | Slash command / skill prompt reading `harness_state get` |

## Plan

1. **Extract host-neutral core**: move tool handler bodies out of `index.ts` into `lib/handlers.mjs` (pure functions taking `{cwd, params}`); `index.ts` becomes registration only. Existing tests keep passing.
2. **MCP server** (`mcp/server.mjs`, stdio) registering the same tools over `lib/handlers.mjs`. Verify with an MCP client test.
3. **Hooks**: `hooks/relay-guard.mjs` reading the Copilot hook payload (tool name, args), reusing `checkWrite`/holdout read guards; deny by exit code. Verify with hostile probes as in P1.3.
4. **Child runner**: `lib/runner-copilot.mjs` implementing the same `runAgent` contract (task, role, owned paths, tokens/turns) via `copilot -p` or the task tool; select by `relay.config.json` `host`.
5. **Packaging**: Copilot plugin manifest bundling skills, agents, MCP server and hooks; README install steps.
6. **Live validation**: repeat the sample-repo medium-feature run with Sonnet orchestrator and Sol specialists under Copilot.

## Risks / unknowns

- Hook payload and deny semantics must be confirmed against current Copilot docs before step 3; bash write guard parity relies on the git-diff revert.
- Child-process model selection and token reporting may differ; budget counts could be approximate.
- Parallel sub-agent isolation (own worktrees) must be created by the MCP tool, not the host.
- Tool names may need a prefix (`relay_`) to avoid collisions with host tools.
