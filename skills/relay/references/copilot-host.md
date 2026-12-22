# Running Relay in GitHub Copilot

Read this when the host is GitHub Copilot (CLI or App) instead of pi. The workflow in `workflow.md` is unchanged; only the mechanics differ. Launch with `RELAY_ROLE=relay copilot --agent relay`.

## Substitutions

| pi mechanism | In Copilot |
|---|---|
| `relay_subagent` | Same name, from the `relay` MCP server (`relay/relay_subagent`). Never use the host's own `task`/`agent` tool for workers. Implementors get their own slice worktree; parallel ones need `independent=true`. |
| `harness_state` | `relay/harness_state` (init, status, set_phase, step, counter, question, answer, artifact, pr_record, budget_forecast, budget_extend, finalize). Never edit `.ai/<slug>/state.json` by hand; the hook denies it. |
| `relay_approval` | Ask the user in chat (use `ask_user` when available) and wait, then call `relay/relay_approval` with `decision=approved` or `rejected` to record it. Never record a decision the user did not give. |
| `relay_checks` | `relay/relay_checks` (baseline, reruns, no-regression). |
| `relay_secret_scan` | `relay/relay_secret_scan`. |
| `relay_pr` | `relay/relay_pr`: plan, then (after the user confirms and you record `relay_approval name=pr decision=approved`) open. Review, doc-review, repair, ownership and lesson actions are `harness_state` actions as in pi. |
| Per-slice worktrees | Created and merged by `relay_subagent`. |

## What is enforced

By the `relay` MCP tools: phase gates, counters and caps, required checks, baseline no-regression, budget and token counts, `pr_record`, finalize.

By the `preToolUse` hook, when installed: state.json is writable only through the harness (also via patch or shell writes); the holdout read block; `git push` blocked before phase `pr` and never forced; per-role write and read rules for `relay-*` agents; per-slice ownership (from the inherited `RELAY_OWNED`). After each implementor, `relay_subagent` also reverts out-of-ownership changes using git diff.

## What is NOT enforced

Instruction-only: who answered an approval (the host cannot verify it), and everything not yet ported: watchdogs and stall kill, notifications, multi-repo workspaces, doc-review and lens state, lesson and ownership-extension actions, `relay_pr`. The root session is fully guarded only with `RELAY_ROLE=relay`. After every worker returns, glance at `git diff --stat`.

## Models

`scripts/install-copilot.mjs` writes a `model:` into each agent from `relay.config.json`: `copilotOrchestrator` for the orchestrator, `copilotTiers[tier]` for workers (falling back to `tiers` with the provider prefix removed). Model names must match what your Copilot plan offers; edit the config if not.
