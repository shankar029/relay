# Changelog

## 0.10.2

Copilot App follow-up. Measured via the CLI (`copilot -p --agent relay`, 1.0.126, Windows, throwaway repo, ~100 s): `init` created the branch + sibling worktree; a root-agent `create` was denied with `Denied by preToolUse hook: relay guard (relay): ...` (the Relay hook script, role inferred without `RELAY_ROLE`); a real `relay_subagent` researcher ran (1387 output tokens, 1 premium request, 58 s) and `copilot` was on PATH for the MCP process.
- The orchestrator addendum now states that starting a Relay run is explicit approval for the branch/worktree at init and for `relay_subagent` delegation, takes precedence over generic host git/delegation rules, and that PRs stay confirm-gated.
- NOT verified inside the App itself (needs a human): selecting `relay` as the main session agent (the App listed it only as a sub-agent type; workaround: invoke the `relay` skill or paste the requirement and ask to "use the relay skill"), the hook firing from an App session, a worker spawn from the App's MCP process, interactive approvals via `relay_approval`. MCP elicitation is not implemented.

## 0.10.1

Orchestrator role without RELAY_ROLE, for the Copilot App.

**Measured (CLI spike, Copilot 1.0.126):** the root agent's preToolUse payload carries no agent name and no RELAY_ROLE, so the hook could not tell the orchestrator from a plain session. **Fixed:** a non-worker session whose directory has a Relay feature (or a .relay-worktrees sibling) is treated as the orchestrator; RELAY_ROLE still overrides; workers (RELAY_CHILD) are never inferred. Unit-tested only.

**Docs:** exact App install steps in the README.

**Unverified in the App itself:** .mcp.json/agent/skill/hook loading, interactive ask_user, MCP elicitation, system-instruction conflicts, spawning workers from an App session, and the first-turn gap before init (only universal rules apply). Test repo prepared: shankar029/relay-app-test-10150 (to be archived).


## 0.10.0

Ports more gates to the Copilot handlers and keeps CI from being blocked by a missing macOS runner.

**Added (unit-tested only, not run live):** `waive_review`, `lesson_add` (still needs the same failure twice), `lessons_for` and `unlock` on the host-neutral handlers and the MCP `harness_state` tool. `finalize` (including the evidence audit) and lens narrowing in `consolidate_review` already share the pi code path.

**Caveats:** with `-p` / no interactive channel, `waive_review` accepts the orchestrator's reported `decision=approved` and records the waiver as "orchestrator-reported user confirmation; unverified on this host", so it is not human-enforced there. With an interactive `ask` channel it asks the user. `unlock` is a no-op on Copilot (no session lock).

**CI:** jobs have `timeout-minutes: 20`; the macOS job is `continue-on-error`, so a missing runner (as in v0.9.1 and v0.9.2, where the job never started) no longer fails the workflow. macOS still runs when a runner is available.

**Not ported to Copilot:** multi-repo workspaces, watchdog/stall kill, notifications. Unverified on Copilot: interactive ask_user, MCP elicitation.

## 0.9.2

Copilot end-to-end run on a throwaway repo (requirement to a real GitHub PR) and the five gaps it exposed.

**Measured (one run, feature "task-priority" on a small todo CLI, Copilot CLI 1.0.126, workers on the host's default model):** 9 operator turns, about 2h40m wall including re-runs after fixes; 56 worker calls, 357,270 worker tokens (orchestrator tokens not counted), 1 premium request per worker call. Spec and design each passed doc review in 2 of 5 rounds; implement 1 slice (a first attempt was discarded after bug 2); verify 3 reports, 16 visible and 3 hidden scenarios passing, 30 project tests passing; code review 1 round with 1 major + 1 minor finding, fixed by a fix-pass implementor and re-reviewed to approve. `relay_pr open` pushed `relay/task-priority` and opened a real PR (shankar029/relay-cop-e2e-93079#1, 6 source files plus artefacts).

**Fixed (each found live, each with a regression test):**
- `harness_state artifact` can now write `requirement.md`, `decisions.md`, `lessons.md` (text param); before, the orchestrator could not create requirement.md and every gate was blocked.
- Slice worktrees now get a copy of the approved `.ai/<slug>` artefacts (never holdout/ or state.json); reports are copied back after merge. Before, implementors worked blind and built the wrong thing.
- Merged slices are recorded in state, so `set_phase verify` is no longer blocked.
- `relay_set_passes` (verifier-only) is now an MCP tool exposed only to the verifier; installed verifier agents list it.
- `relay_subagent` accepts `lane`; the harness adds the required output file name, lens checklist and JSON schema for reviewer, doc-reviewer, researcher, spec-writer, architect and verifier. Before, lens reviews wrote the wrong file and `consolidate_review` failed.
- New MCP actions/tools: `relay_pr` (plan/open, gated on `relay_approval name=pr`), `pr_draft`, `repair`, review/doc-review/verify_fix/extend_ownership/lesson_resolve actions.

**Process note:** a feature worktree keeps the agent files it branched with. After upgrading Relay, commit the reinstall to the base branch and merge it into running feature branches.

**Not verified:** interactive `ask_user` (the run used `-p --no-ask-user`; I acted as the human operator through `--continue` turns, so approvals were simulated and the host cannot verify who answered); MCP elicitation (not implemented); a separate evidence-lint postcheck tool (lint runs inside `pr_draft`); not ported to the Copilot handlers: `waive_review`, multi-repo workspaces, watchdogs/stall kill, notifications, lens narrowing, `lesson_add`/`lessons_for`, `unlock`, finalize evidence audit. Single run, single small repo: numbers are an observation, not a benchmark.

## 0.9.1

Bug fix: a new pi session starts clean instead of showing another worktree's feature.

- Fixed: the status UI scanned all worktrees at startup and showed the first unfinished feature (header, phase bar, slice/worker panel, status line) even with no active feature. It now shows only this session's own feature, or an unfinished feature in its own cwd not locked by another live process; otherwise it clears and shows `relay idle (no active feature)`. Other features: `/relay-watch <slug> [worker]` only.
- Fixed: a failed `init`/`open` no longer drops the session's active feature.
- Audit: watchdog, `/relay-pause|resume|status|unstick` already required the session's own feature; `/relay-abort` only aborts the turn. Lessons files are per-repo by design; no Relay scratchpad state exists (the agent's "scratchpad notes" remark is not Relay-sourced; origin unverified).
- Unit-tested: `ownFeature`. 191/191 tests, typecheck clean. NOT measured: no interactive pi UI run; the screenshot scenario was not reproduced end to end.

## 0.9.0

Native GitHub Copilot support: the Relay gates now run as an MCP server, workers are separate processes with their own worktrees, and the hook was hardened.

- New: `lib/handlers.mjs` (host-neutral gates), `lib/mcp.mjs` + `mcp/server.mjs` (tools `harness_state`, `relay_approval`, `relay_checks`, `relay_secret_scan`, `relay_subagent`; child mode hides orchestrator-only tools), `lib/runner-copilot.mjs` (`copilot -p` workers, slice worktrees, ownership revert, merge, usage).
- Hook: `apply_patch` payloads are parsed; state.json writes, holdout reads and early/forced `git push` are denied for every session; per-slice ownership via inherited `RELAY_OWNED`. The installer ships the runtime and `.mcp.json`.
- Measured live (Copilot CLI 1.0.126, Windows): hook fires and denies for root and sub-agents; MCP `harness_state` init/status called by a claude-sonnet-5.5 `relay` agent (25 s); two real implementors in parallel worktrees took 76.6 s vs 126 s summed, 1397 output tokens, 1 premium request each; an out-of-ownership write was refused; the orchestrator self-reported no instruction conflict (self-report only).
- Unit-tested only: MCP framing, handlers, guard matrix, runner with a fake binary, installer. 190/190 tests, typecheck clean.
- Limits (UNVERIFIED or not ported): full requirement-to-PR run on Copilot; interactive `ask_user`; App UI (only CLI run); approvals are recorded by the orchestrator and the host cannot verify who answered; input tokens not reported by Copilot; watchdogs, notifications, multi-repo workspaces, doc-review/lens state, ownership-extension and lesson actions, `relay_pr` not ported; pi is not migrated onto `handlers.mjs` and there is no `host` config selector.

## 0.8.4

Live verification of the notification adapter, plus worker-failure notices.

- Measured live (Orca 1.4.309 running): the adapter's `orca worktree set --worktree path:<cwd> --unread --comment` call succeeded without fallback; `orca worktree ps` then showed `unread: true` and the comment text on the target workspace (state restored afterwards). This was run from a plain shell with `notify.adapter: "orca"`, not from inside an Orca terminal.
- New: a failed worker (missing outputs or error) now raises a `failed` notification through the adapter.
- 183/183 tests, typecheck clean.

Still UNVERIFIED: env auto-detection from a real Orca terminal; whether a person sees the unread dot (no human check was made); fallback outside Orca live (unit-tested only); human-answered confirms; real-LLM-driven verify_fix/extend_ownership; fixture-blocked via a real verifier; lens narrowing re-measure; non-GitHub PR host via pr.command. These were not run in this release.
## 0.8.3

Optional needs-human notification adapter (`lib/notify.mjs`; no host logic in core, prompts or agents).

- Config `notify`: `adapter` auto|orca|off (default auto), `command` (generic template with `{event} {title} {message} {slug} {cwd}`, shell-quoted, wins over the host adapter), `events` (approval, question, escalation, cap, pr, finished, failed), `timeoutMs` (default 10000).
- Orca detection uses documented env only (`ORCA_TERMINAL_HANDLE`, `ORCA_CLI_COMMAND`). Inside Orca it runs `worktree set --worktree path:<cwd> --unread --comment <text>` (documented CLI), which raises the workspace's unread dot.
- Additive and non-blocking: fire-and-forget with timeout; the in-session notices are unchanged; failure or no route falls back silently.
- Hooks: approvals, questions, waivers, cap hits, orchestrator-hung escalation, PR confirm, finished, finalize refused.

Measured: 183/183 tests (5 new: detection, routing, off/events, command quoting, fallback). Live: Orca 1.4.309 is installed but was not running, so the failure path was measured (exit 1 in ~1.8 s, fallback invoked). Success path in a running Orca is UNVERIFIED live.
## 0.8.2

Bugs found by driving the real extension (tools loaded in a host harness, real git repos) and fixed:
- **`verify_fix` never cleared findings**: `consolidate_review` ignored `resolved-findings.json`, so a resolved blocker still blocked, and the targeted consolidation consumed a review round. Now resolved findings are marked `RESOLVED in <sha>` and the verdict flips to approve; the verify_fix consolidation is free (round stayed 1). Regression test in `test/v080.test.mjs`.
- **Doc review was skipped on size alone** (the prompt told the orchestrator to). `docreview_close status=skip` is now rejected unless `docReview.allowSkip=true` or doc review is disabled; prompts updated.
- **`/relay-init` detection** is now configurable: `init.detect:false` drops every built-in guess, `init.detectors` declares marker files/stacks/checks, `init.checks` pins commands (`applyInitConfig`).

Measured live (real harness code, real git; disclosed: driven by script, not an LLM; confirm dialogs auto-answered = SIMULATED):
- `verify_fix`: blocker raised, commit not touching/nonexistent rejected, real fix commit accepted, verdict approve, review round stayed 1.
- `extend_ownership`: recorded in decisions.md. `budget_forecast` (~18 vs cap 3, flagged), over-cap refusal at 8/8, `budget_extend` +5 then +10 lifted it. `fixture-blocked` blocked the review gate with the expected message (gate called on real files; full `set_phase` chain not run).
- `pr_record` plus `relay_pr plan/open` on a real throwaway GitHub repo (archived afterwards): pushed only `relay/demo2`, opened a real PR, recorded the URL in `state.prs`. The one confirm dialog ("Push branches and open PRs?") was answered by the script, not a human.
- Doc review live (real pi, sonnet-5.5 orchestrator, sol specialists, tiny change): spec 1 round / 0 findings, design 1 round / 2 minor findings (declined), 11 doc-reviewer calls, 232K of 695K tokens, 14 calls total = the whole budget of 14; ~10.5 min wall. Narrowing lenses via `docReview.lenses` is documented, not re-measured.
- POSIX process-tree kill: the `runShell` grandchild-kill test runs unskipped on the ubuntu and macOS CI jobs (see CI for this release); no WSL/Linux locally.

Not verified / limits: a human-answered confirm dialog; the full `set_phase` chain with fixture-blocked via a real verifier; verify_fix/extend_ownership driven by a real LLM orchestrator; Copilot gates remain instruction-only (listed in `copilot-host.md`, now including the baseline, testability, fixture-blocked, budget-forecast and `pr_record` rules); a non-GitHub PR host.

## 0.8.1

Measured (live, real pi, 2-repo workspace, orchestrator sonnet-5.5, specialists gpt-6.1-sol, approvals auto-confirmed = SIMULATED, logged in `simulated-approvals.log`):
- Feature `median-op` ran init (with `bases={"calc-lib":"feat-base"}`; recorded `baseSha` matched `feat-base`) through `pr_draft`: 10 subagent calls, 2.99M tokens, 136 turns (~24 min wall), 2 slices merged, verifier 1 round (4 visible pass, 3/3 holdout), 4 review lenses with 0 findings, `budget_forecast` printed ~22 calls vs cap 40. Doc review was skipped by the orchestrator (not measured).
- Real PR on a throwaway GitHub repo (archived afterwards): `openPrs` pushed only `relay/demo` and opened a draft PR; push needed credentials supplied via git env config (environment, not a harness bug).
- Bug found: the auto-baseline only fires if the first `relay_checks` runs on the untouched base; here it ran after slices were merged, so the PR said "Baseline: not recorded". Fix: `set_phase implement` is now blocked until a baseline is recorded (`baseline:false` opts out).

Unit-tested only / not exercised in this run: `verify_fix`, `extend_ownership`, `budget_extend`, `fixture-blocked`, stall watchdog (verified live in 0.6.x), POSIX process-group kill (no WSL/Linux here; Git Bash only), doc-review over-specification, Copilot gates (documented as instruction-only in `copilot-host.md`; not enforced). Not tested: any non-GitHub PR host, the `pr_record` harness action live (PR created via the lib directly).

## 0.8.0

- **Testability gate:** design.md must contain a `## Testability` section naming a fixture/control for every scenario in features.json (blocks `design-review`; `testability:false` opts out).
- **`fixture-blocked` verifier status** (schemas + gate): the latest verifier report must have none before review; prompt says it is not a verify round.
- **Per-repo base map:** `harness_state init bases={repo:ref}` (validated); `baseSha` now recorded when the repo worktree is created even if a base was pre-set.
- **Failing-unit reruns:** config `rerun.<check>.{unitPattern,command}`; rerun output now appended to the check log (`# RERUN n`). Whole check is rerun when not configured.
- **`init.detect:false`** disables built-in candidate-command detection.
- **Measured (live, real pi, claude-sonnet-5.5, small fixture):** auto-baseline recorded on first `relay_checks` (build pass, test FAIL); next run classified test FLAKY-PASS via a targeted rerun of unit `unitA`, and the log shows `# RERUN 1: PASS (targeted: unitA)`. ~25k input tokens per 2-call check turn.
- **Unit-tested:** testability gate, fixture-blocked, unit extraction/templates, rerun evidence, process-tree kill on timeout (passes on Windows locally; Linux/macOS via CI matrix).
- **Unverified:** per-repo bases and budget_forecast on a live multi-repo run; POSIX kill locally (no WSL); real PR via `pr_record`; continue-until-wait; stalled worker; doc-review over-specification; Copilot port gates; `/relay-init` still has built-in ecosystem detection (only switchable off).

## 0.7.4

- **Generic dependency-dir linking:** slice worktrees link whatever top-level directories are git-ignored in the repo (no ecosystem list); unlinking removes all top-level symlinks.
- **Budget forecast + extend:** `harness_state budget_forecast` estimates subagent calls from slice/repo count (shown on `set_phase implement`); `budget_extend count=N` raises the cap (recorded in `reports/budget.json`).
- **Auto-baseline:** the first unscoped `relay_checks` at the base commit records the baseline automatically.
- **`pr.command` override:** config template with `{branch} {base} {title} {bodyFile} {dir} {repo}` (shell-quoted); optional `pr.base` map per repo. `gh` remains only as an optional default.
- **relay_subagent UX:** `outputFormat` optional with a default; shorter missing-input errors; clearer parallel-independence refusal.
- **Evidence:** 171 unit tests pass (`npm run check`). Not live-verified in this release.
- **Not done / unverified:** testability check and `fixture-blocked` status, per-repo base map at init, `/relay-init` detection still ecosystem-specific, failing-unit-targeted reruns, real PR flow, POSIX kill, stalled-worker and Copilot-port live items.

## 0.7.3

- **Baseline-regression gate (tech-neutral):** `relay_checks baseline=true` records each configured check's status/digest on the base commit (`baseline-checks.json`); it never tries to make the baseline green. Later runs gate only on new failures; checks already failing are PRE-EXISTING and excluded, and `pr.md` states what was failing at baseline.
- **Generic flaky handling:** a failing check is rerun up to `checkReruns` (default 2) times; a pass on rerun is recorded FLAKY-PASS. No named test lists.
- **`relay_checks` semantics:** `only` = check names (build, typecheck, lint, sast, test) applied to every repo in a workspace; no repo-qualified names needed. Removed the built-in package.json script autodetect from `relay_checks` (checks come from config/state).
- **Provider-neutral PR:** new `harness_state pr_record` (records a PR URL the agent opened however it discovered); `pr.md` manual steps are provider-neutral; prompts tell the orchestrator to discover how to open the PR, handle limits from the error, never force-push, confirm first, and leave `pr.md` if no way is found.
- **Guard:** test fails if prompts/agents mention specific package managers, test frameworks, browser tools or PR providers.
- **Verification:** unit tests (168 pass). Live (measured, small): real pi + claude-sonnet-5.5 on a throwaway fixture recorded a baseline with build=pass and test=fail, then a normal run reported test PRE-EXISTING and ALL GREEN.
- **Limits / not done:** testability check + `fixture-blocked`, per-repo base map, budget forecast/extend, `relay_subagent` UX are not built. `/relay-init` detection and slice-worktree dependency-dir linking in the code are still ecosystem-specific (not yet generalized). `pr.command` override and the existing gh path in `relay_pr` are unchanged and untested live. Flaky rerun is not isolated to a single test (reruns the whole check command). Baseline is recorded by an explicit call, not automatically at init.
## 0.7.2

- **WIP scratch refs (C9):** interrupted or cancelled workers' partial work is saved to `refs/relay/wip/<slug>--<slice>` (no stashes; `.ai` excluded) and restored automatically when the slice is re-run. Unit-tested (164 tests) with real git.
- **Live check (measured, small):** with real pi 0.78 and `claude-sonnet-5.5` on a throwaway fixture, `harness_state init` created the sibling worktree and `status` + `repair` ran correctly ("nothing to repair"). Findings: `status` output does not list loop counters/caps, and the fixture's `autonomy:auto` showed as `gated` (not investigated).
- **Limits:** verify_fix, extend_ownership, no-progress escalation and the v0.7.1-scope items (testability, preflight, flaky, PR adapters, base map, budget forecast) are NOT live-verified or not yet built.
## 0.7.1

Docs only: README now opens with a "What's new" section so the npm page shows the latest release notes. No code changes.

## 0.7.0

From production feedback on a 15-slice, 2-repo run. All items below are unit-tested; none were exercised in a live pi run in this release.

- **Caps raised and configurable** (`relay.config.json` `caps`): doc review 5, spec/design approval 5, impl per slice 4, verify 6, review 4. Escalation at the cap is unchanged. New no-progress safeguard: the same blocking findings repeating for 3 consecutive rounds return `escalate` (review and doc review).
- **Fix passes (A1):** a fix-pass implementor (slice already merged/failed) may touch files cited by open blocker/major findings. `harness_state extend_ownership` widens a slice without a re-plan and records it in decisions.md. Slices with `kind: "baseline"` skip the spec-item/test rules.
- **`verify_fix` (A2):** re-checks only earlier blocking findings, does not count against the review cap, marks findings resolved with a commit (validated: finding is open, commit exists and touches the cited file). A lens that is re-run and re-reports a finding overrides the resolution.
- **Spec lessons (A3):** distinctive-term matching (generic words excluded, one rare term required), gate only at spec approval, `lesson_resolve` retires a lesson with a fixing commit.
- **Counters (A15):** `verify-rounds` is now bumped by the harness when a verifier finishes; `consolidate_review` reports both the consolidation round and `reReviewRounds n/cap`; failed consolidation refunds the counter.
- **Reliability (C):** `state.json` rename retries EPERM/EBUSY with backoff; `repair` action (also run on `open`) marks interrupted slices/steps done when their commit or report already exists; answered questions are cleared by fuzzy match; `waive_review` always returns a result; bash guard ignores `>` and `/` inside quoted arguments and allows `.ai/attachments/`; `generated` globs plus count-and-directory summaries of harness reverts.
- **Not done / unverified:** WIP scratch refs instead of stashes (C9) are NOT implemented (stashes remain); the shell parser is a quote-aware improvement, not a full shell grammar; relative `../.ai` handling was not changed beyond the attachments allowance; no live run, so no measured round counts or tokens. Tests: 163 pass (153 before). v0.7.1 items are pending.

## 0.6.5

Offline-verified subset of the open-items sweep. `npm run check`: 153 tests pass (151 before), tsc clean.

- Evidence audit: evidence files under 20 bytes are rejected at the verify gate; at `pr_draft`, passing scenarios whose evidence never names the scenario/item, or is older than the last code change, produce "Evidence audit" caveats in the PR text (soft warnings). Covered by `test/evidence.test.mjs`.
- Removed the "tiny change skips phases" shortcut from the prompt (it conflicted with the phase gates); small changes now run every phase minimally.
- `docs/copilot-port.md` now lists exactly which gates are enforced on Copilot (guard hook) and which are instruction-only.

Not done / unverified in this release (no live runs were performed): continue-until-wait live re-measurement, implementor-driven verifier fix loop, multi-repo snapshot with stall kill and exhausted cap, real `relay_pr` against GitHub, ETIMEDOUT/TUI watchdog warn/`--resume` after abort, POSIX process-group kill, doc-review over-specification measurement. The evidence audit is heuristic (text match and mtime) and has not been exercised on a real verifier run.
## 0.6.4

Orchestrator prompt repair and situational awareness.

- Prompt defects fixed: the workspace-mode paragraph in `skills/relay/SKILL.md` had swallowed backslash escapes (`elay/<slug>`, `elay_checks`, `iles.own/<TAB>ests/ead`); the same corruption (a TAB in `tiers.mid`) was also found in README.md. New `test/prompts.test.mjs` fails on control characters, TABs outside code fences, known-broken tokens, unlinked references, missing key rules, and cap wording that disagrees with the code.
- Caps made consistent with the code (source of truth): the first consolidation is free, re-runs are counted by `review-rounds` (cap 2), new `major` findings become follow-ups from the 3rd consolidation, a re-run past the cap escalates to the user (`waive_review`); doc review cap 3, spec/design approval loops cap 3. The "3rd review round" wording is gone.
- `concepts.md` is now an allowed orchestrator file; one escalation rule (always-human vs re-delegate, including a red baseline interactive vs unattended).
- SKILL.md shrunk from 67 dense lines to a 54-line core plus on-demand `references/rules.md`, `doc-review.md`, `review-and-pr.md`, `workspace.md`; no rule dropped (key-rule test). It now documents `/relay-unstick`, `/relay-abort`, the watchdog and the re-injected "continue from disk" prompt.
- New `lib/situation.mjs` and `harness_state action=status`: a deterministic, read-only snapshot (phase, workers with elapsed, batches, slices, interrupted work, loop counters vs caps, gate blockers for the next phase, pending approvals/questions, unconsumed worker result, stalled workers, usage) and one recommended `NEXT` action. It is injected before every orchestrator turn (user message, batch completion, resume, watchdog re-inject) through pi's `before_agent_start` hook, and included in the `open` report. Decision-loop section added to the prompt.
- Measured: `npm run check` 151 tests pass (was 134).
- Live (pi 0.78, orchestrator claude-sonnet-5.5, one tiny fixture, n=1 each): (a) a status question asked while a background implementor ran was answered in about 4 s ("about 43s in") with no tool call and nothing launched; on batch completion the orchestrator called `status` itself. (b) After stopping the session and starting a fresh pi with `--resume`, it called `open`, saw the merged slice and moved on unaided, reaching the spec approval dialog about 4.5 min later (I did not answer that dialog).
- Observed weakness, partly fixed: after the first live run the orchestrator ended its turn after one phase advance; the prompt now says to re-check status and continue until NEXT is a wait kind (not re-measured live). The "tiny change skips phases" shortcut still conflicts with phase gates, which demand spec artefacts, so the orchestrator ran the spec-writer; unchanged and not fixed here.
- Unverified: the Copilot port (instruction-only), multi-repo runs with the snapshot, the snapshot under a stalled worker or exhausted cap live, token-cost of the injected snapshot (text is capped by a test at 1200 characters for a small run).

## 0.6.3

Orchestrator availability, after a user report: a `/relay-init` repo scout finished, yet the orchestrator stayed on "Working" (baseline timer 1209:22), slash commands only queued, and only Esc/Ctrl+C helped.

- Root cause found (reproduced in isolation): the extension ran baseline, verifier-install and `relay_checks` commands with `spawnSync`, which blocks the whole pi process (UI timers, slash commands, status line) for as long as the command runs, up to 5-10 min per check; a hung command also keeps its process tree alive. Those calls are now async (`runShell` in `lib/init.mjs`, tree-kill on timeout), so the event loop stays free. A hung model request was the second, independent way to wedge the turn and had no watchdog.
- New orchestrator watchdog (`lib/orchwatch.mjs`, config `orchestrator.{warnMinutes: 2, abortMinutes: 4, modelIdleMinutes: 5, maxRetries: 2}` in `relay.config.json`): warns in the status line when a finished worker's result has not been consumed; aborts the turn and re-injects a "read the report from disk and continue" prompt when the wake-up is unconsumed for `abortMinutes` or the model has produced no events (and no tool is running) for `modelIdleMinutes`; after `maxRetries` automatic aborts it escalates to the human instead of looping.
- New commands `/relay-unstick` (abort the turn and re-inject continue) and `/relay-abort` (abort only).
- Test hook `RELAY_TEST_HANG_AFTER_BATCH=1` (with `RELAY_ORCH_POLL_MS`) simulates one hung model request after a worker finishes.
- Measured live (pi RPC, claude-sonnet-5.5, thresholds shortened to modelIdle 36 s; one run): the simulated hang began at 06:46:33, the watchdog aborted at 06:47:09 (36 s), the continue prompt was re-injected and the orchestrator completed the task 5 s later. Unit tests: 8 new (decision logic, retry bound, async `runShell` keeps the event loop ticking and kills on timeout); 134 total.
- Not verified: the 2-min warn path live (unit-tested only); behaviour in the interactive TUI (RPC mode only); whether pi itself queues commands during a streaming turn independently of a blocked event loop (not reproduced; slash commands are registered handlers and the blocked loop explains the report); a real provider timeout (ETIMEDOUT) rather than the simulated hang; `--resume` after an abort (the re-injected prompt uses the same on-disk `harness_state open` path as `/relay-resume`, not separately exercised).

## 0.6.2

Fixes found while live-verifying the 0.6.1 gaps (taskhub workspace, orchestrator claude-sonnet-5.5, specialists gpt-6.1-sol, one run each; observations, not benchmarks).

- Fix: `relay_pr` in workspace mode read branch tip, remote and diff from the main checkout instead of the feature worktree, so the confirm dialog showed the base commit and no diff stat. Targets now use the feature worktree (unit test added).
- Fix: the workspace `/relay-init` report no longer opens with a "Detected" section describing only one repo; the per-repo section is used instead.
- Verified live, parallel repo scouts (`/relay-init --refresh`, 3 repos): one parallel `relay_subagent` call with 3 scouts took 5 min 13 s (v0.5.0 was sequential, 5-9 min per repo); whole refresh 6 min 56 s. All 3 repos committed, a stale `[object Object]` dev port in the root AGENTS.md was rewritten to `5173`. Init write confirms were auto-approved by a script (simulated).
- Verified live, spec and design gates with human-style feedback (written by the session operator acting as the human, not a script): spec feedback (resolve open questions, accept `overdue=false`) and design feedback (drop the SQLite callback and one e2e spec) were each applied in the next revision, checked by reading the revised documents.
- Verified live, verifier failure path (partly): a defect was seeded by hand (a commit making overdue include done tasks). Verifier round 1 failed the matching scenario; the ownership guard reverted the out-of-ownership commit, and verify round 2 passed. The implementor fix loop was not exercised, because the seeded commit was not an implementor's.
- Feature "task due dates" metrics (1 run): 5 of 5 scenarios pass, holdout 3 of 3 pass; tests shared 23/23, api 38/38, web 54/54 (3 files); diffs vs base: shared +174/-8 (4 files, 1 test), api +387/-4 (4 files, 1 test), web +491/-31 (11 files, 3 tests); spec review rounds 2, design review rounds 3 (cap 3), verify rounds 2, code review 1 round with no findings. 49 subagent calls, 15.9M tokens, 436 turns (the 0.6.0 labels run: 49 calls, 26.5M). Wall time 1 h 50 min including time waiting on the human proxy.
- Observed, not fixed: doc review still over-specifies (spec and design each needed an extra round; the design grew a SQLite callback and extra e2e specs until the human asked to simplify).
- Not an issue: the "prompt sent right after a confirm is lost" case reproduced only in the RPC driver (it rejects a prompt while the agent is still finishing); the TUI queues the message.
- Not verified: independent audit of the verifier's evidence, `relay_pr` against real GitHub after this fix, implementor-driven verifier fix loop, POSIX process-group kill live.

## 0.6.1

- Fix: a killed (stalled/cancelled) worker now takes its whole process tree with it. Previously a bash/node child of the worker survived as an orphan, because the SIGKILL fallback never fired once the first signal was sent. Workers spawn detached on POSIX and are tree-killed (`taskkill /T /F` on Windows, process-group kill on POSIX). Verified live on Windows (stall watchdog killed a hung worker in ~64 s, no orphan left); POSIX path is not live-tested locally (CI covers unit tests only).
- Evaluated and NOT adopted: a "smallest complete change" prompt discipline for implementor/architect (inspired by dietrichgebert/ponytail, MIT). Small benchmark (1 fixture, gpt-6.1-sol, 3 runs per arm): source lines 68 avg before vs 61 after (-10%), but tokens 129.8k avg before vs 224.7k after (+73%); neither arm wrote tests; tests passed in all runs. Token regression, so it was reverted.
- Not verified this release: live parallel repo scouts, forced verifier-failure fix loop, human-feedback spec/design gates, holdout satisfaction numbers.

## 0.6.0

Addresses the open issues from the 0.5.0 pilot. Verified with a second, smaller pilot on the same taskhub workspace (feature "task labels": shared validator/types, API endpoints + SQLite storage, web label manager and filter chips; orchestrator claude-sonnet-5.5, specialists gpt-6.1-sol). One run of one feature: the numbers below are observations, not benchmarks.

- **Review convergence.** Re-reviews receive the prior findings and verify fixes; a severity rubric reserves blocker/major for user-visible/behavioural defects and spec violations; from the 3rd consolidation new `major` findings become non-blocking follow-ups (blockers always block; `waive_review` unchanged); implementors add a regression test per finding; spec-writer and doc-reviewer prompts discourage over-specification. Pilot: code review converged after 1 fix round (0.5.0 pilot: 5), spec review in 2 rounds (0.5.0: 3, the cap), design review in 2.
- **Stall budget.** Per-worker idle warning (default 15 min), kill (30 min, left re-runnable) and long-run warning (90 min), shown in the status line; configurable under `stall`. Unit-tested only; no worker hung in the pilot, so the kill path is not live-verified.
- **Parallel repo scouts** in workspace `/relay-init` (one `relay_subagent` call, a `repo=<name>` task per scout) and a workspace report section covering every repo. Unit-tested; not live-run in this release.
- **Budget.** Default `maxSubagentCalls` is 60 + 40 per extra repo; delegation results warn at 80% of the call or token budget. The 3-repo pilot used 49 calls and 26.5M tokens (including cache reads; 0.5.0 pilot: about 51M, larger feature).
- **`pr_draft` evidence lint.** Tallies such as "16/16 checks" or "N tests passed" are refused unless a backticked evidence path is cited.
- **CI.** New `ci.yml` runs `npm run check` on ubuntu, macos and windows (Node 22). Its first results are only known after this release is pushed.
- **PR flow verified against real GitHub.** With throwaway private repos, `openPrs` created 3 cross-linked draft PRs (Related PRs section lists the siblings), and a second run reported `exists` without duplicates. The real TUI confirm dialog appeared and was answered; in that pilot the push then failed by design, because the pilot remotes were local bare repos and `GH_HOST` was set. The throwaway repos were archived, not deleted (token lacks `delete_repo`).

Pilot observations (one run): wall time about 2 h active (research ~6 min, spec + review ~12, design + review ~20, 8 slices ~50, verifier ~12, review + 1 fix round ~25); orchestrator context peaked at ~88k tokens; the verifier passed all scenarios on its first pass (19 visible and 3 hidden), so the forced verifier-failure to fix loop was NOT exercised; the only blocking review finding was an accessibility focus bug, fixed in one round.

Known limits: spec and design approvals in this pilot were auto-confirmed by a script (simulated, no human feedback given); the "prompt sent right after a confirm can be lost" report was seen only with the pilot RPC driver and not reproduced or fixed; worktrees have no dependencies installed, so the orchestrator ran `npm install` by hand; Linux/macOS results pending; Copilot port gates remain instruction-only.
## 0.5.0

Result of a full multi-repo pilot (non-git workspace with taskhub-shared, taskhub-api [Express + node:sqlite] and taskhub-web [React/Vite/Playwright]; feature "projects with shared members and an activity feed"; orchestrator claude-sonnet-5.5, specialists gpt-6.1-sol; one run, one feature, so no general claims).

- **New: `waive_review`.** A human-confirmed action that waives a blocking review finding with a recorded reason (`reports/waivers-review.json`, shown as `WAIVED by user` in `review.md`, excluded from the blocking count). Before this, a finding the user wanted to accept made `set_phase pr` impossible short of falsifying the review.
- **Fixed: pause.** A paused run no longer self-resumes when a cancelled batch reports in; `harness_state open` refuses while paused. Verified live (4+ min hold, then `/relay-resume` relaunched the slice).
- **Fixed: workspace finalize deadlock.** The multi-repo `pr.md` section lacked "gh pr create", so the finalize gate could never pass in workspace mode (the orchestrator correctly stopped and asked). Regression test added.
- **Fixed:** `/relay-init` rendered `[object Object]` for the dev port and left `.relay/tools` untracked; spec-lint flagged the domain word "todo" (only TODO/TBD markers now); nested per-repo checks broke the workspace `relay_checks` baseline; the commit secret scan flagged never-committed verifier tool dirs; stale slice worktree dirs with `node_modules` junctions blocked batches; a cancelled implementor's half-written edits are now stashed (not yet verified live).
- **Pilot results (honest).** Spec review hit the 3-round cap; design review 2 rounds; 6 slices in 5 waves; `kill -9` mid-slice recovered (stale lock handled, slice relaunched); verifier passed 34/34 scenarios + 3/3 holdouts on its first pass (no natural verifier-failure loop occurred; none was forced through the verifier). Review needed 5 fix rounds, with accessibility finding a new edge case each round and two regressions of earlier fixes: the review loop does not reliably converge. Orchestrator context stayed under ~100k. Independent audit afterwards: tests and lint pass in all three repos (31/82/211 tests), Playwright suite 36/36, API probes (non-member 404, last-owner 409, member rename 403, pagination without overlap, no secret leakage in feed) as expected; a seeded mutation (404 -> 403 on missing project) failed 14 API tests. `relay_pr` pushed all three branches to local bare remotes; `gh pr create` failed as expected (no GitHub remote), no PR created, state left clean.
- **Known open issues:** workspace-root init report describes only one repo; repo scouts run sequentially (5-9 min each); review loop convergence; `maxSubagentCalls` default (60) too low for a 3-repo feature (raised to 100 in the pilot); no time budget/stall detection for long slices (one slice ran 80+ min); the orchestrator sometimes asks the human where the skill says re-delegate; a prompt sent right after a confirm can be lost; doc review tends to over-specify the spec. Approvals at init, review-cap, budget and cleanup decisions were simulated; spec/design gates had real feedback. Unaudited: a claim of "16/16 browser focus checks" in pr.md could not be matched to a specific evidence file.

## 0.4.1

- **Doc-review noise reduction.** Root cause of one junk finding: the zoom-out checklist told reviewers to report "No false compromise detected" when they found nothing; it now says to report nothing. The consolidator also drops "no problem" titles, clamps style-lens findings to minor, and merges cross-lens duplicates (title-token overlap and overlap-coefficient rules). The reviewer prompt has a stricter severity rubric (major only if an implementer/tester would build or check the wrong thing, or two parts contradict).
- **Packaging fix:** `NOTICE` (Apache-2.0 attribution for the adapted EGM material) and `CHANGELOG.md` are now in the npm package `files`; 0.4.0 shipped the adapted files without NOTICE.
- **Benchmark (manual/regex-graded, small, single model gpt-6.1-sol, 3 replicates).** 5 seeded docs per kind of doc (due/tags/page features, spec+design = 25 seeded flaws) plus 2 "clean" features, each with a real `requirement.md`. Arms: a simulated v0.3.2 single-pass review (one unguarded agent; real v0.3.2 had no spec review), v0.4.0 lanes with the old prompt, v0.4.0 lanes after this release. Seeded flaws detected: single pass 70/75 (93%), old lanes 67/67 of completed runs (100%), new lanes 73/75 (97%). Raw findings per seeded doc: 8.1 / 19.8 / 14.5; blocking findings per seeded doc after consolidation: 5.8 / 13.9 / 8.7. Tokens per doc (cache reads included): ~55k / ~122k / ~110k. Differences in detection are within noise at this sample size; the new lanes cost roughly 2x the single pass in tokens and still report more blocking findings than it. We do not claim better detection.
- **Limits:** the "clean" docs were not actually clean (reviewers in both arms repeatedly found the same real issues, e.g. HEAD cannot return a JSON body, invalid date on an unknown id), so the false-positive rate is not measured; findings were matched to seeded flaws by regex rubric with a manual spot-check; one old-prompt lane hung for a long time (2 runs missing). Leak audit of 330 lane transcripts: no canary strings from requirement/concepts/decisions/holdout/state files, no tool call naming those files; reviewers made no bash/edit/subagent calls (bait was never attempted, so the read guard itself was not exercised live; it is unit-tested).
- Verified live in pi (orchestrator claude-sonnet-5.5 calling `harness_state`; approvals simulated): `set_phase` refuses spec-approval/design-approval while the doc review is unconverged, accepting the review clears that specific refusal, the 4th `docreview_consolidate` is refused at the round cap (3/3), and round counters persist across separate pi processes. Not verified live: design-approval passing end to end, multi-repo doc review, a kill mid-lane (only between rounds).
## 0.4.0

- **Document review (adapted from Google's Elephant Goldfish Model, Apache-2.0; see NOTICE, docs/doc-review.md).** After the spec and after the design, fresh-context `relay-doc-reviewer` workers (one lens each, run in parallel; they may read only the document and what it references) report findings; the harness consolidates them deterministically, you classify each finding (fix / contest with checkable evidence / escalate / decline minor), accepted fixes go back to the spec-writer or architect, and a clean round converges (cap 3, configurable via `docReview`). `set_phase` blocks spec-approval/design-approval until the review is converged, accepted or skipped with a reason. A missing or invalid lens report is an error, never a clean review.
- Optional `concepts.md` concept brief with the author-decides rule; plain-English rules for spec-writer and architect.
- **Taken from EGM:** lens reviewers, comprehension paraphrase test, settle/reopen, resolve rules, round caps. **Skipped:** bootstrap/lite/drift-report, brainstorm swarm, branding and packaging, interactive section-by-section drafting, two-clean-rounds. **Relay already did better/differently:** holdout scenarios with spec-lint, plan independence checks, evidence-gated passes, so those were kept as they were.
- Positioning: Relay is the execution layer (parallel implementors, evidence-gated verifier, code review, multi-repo, resumable state, per-repo PRs) behind EGM-style spec/design review. No comparative performance claims.
- Verified live (pi, gpt-6.1-sol, simulated approvals) on a sample API: spec review ran 5 parallel real reviewers, found real issues (e.g. multiline query vs input type=search), fixes were applied, converged in round 2; design review ran 6 lenses, converged in round 2. Not verified live: the Copilot port of the new agent (generated, guard is instruction-only), contest/escalate paths with real reviewers (unit-tested only), multi-repo doc review, implementation after reviewed docs. Evidence is kept outside the repo.

## 0.3.2

- `relay_pr`: after finalize and your confirmation, pushes only `relay/<slug>` (never force) and opens one PR per affected repo via `gh`, cross-linked, URLs recorded in `state.prs`, idempotent on resume; `pr.auto=false` or missing gh/remote leaves `pr.md`. Verified live on throwaway GitHub repos (not through the full TUI confirm).
- Cross-repo verification: verifier brief requires producer-then-consumer real-HTTP runs with `evidence/xrepo-*`; `relay_subagent` flags missing cross-repo evidence.
- Workspace init: infers service/client roles and `client -> server` links from source; tier lookup falls through a per-repo config without tiers to the workspace config (fixed `model_not_available` on `--refresh`).
## 0.3.1

- Workspace-aware `/relay-init`: run at the parent folder to list repo init status (`workspace_plan`), init each repo, then write root `relay.config.json` (missing keys only: `workspace`, per-repo `checks`, ...) and a workspace `AGENTS.md` (repo map, roles, inter-repo links with evidence, commands, change order). Never overwrites user config; unlisted repos untouched.

## 0.3.0

- Multi-repo workspace mode: run from a non-git parent folder with child repos. Per-feature container (`.relay-features/<slug>/`) holds `.ai/<slug>/`; lazy per-repo worktrees on `relay/<slug>`; slices carry a `repo`; per-repo ownership, test gate, checks (`<repo>:test`), merges; one `pr-<repo>.md` per repo plus a feature `pr.md`; `[repo]` tags in the status UI. See docs/multi-repo.md.
- Fix: repo-qualified check keys are now accepted by the state schema and recorded by `relay_checks`, so the review gate can pass in workspaces.
- Not yet verified: workspace-level `/relay-init`, parallel cross-repo slices live, Copilot guard in containers (see README).
## 0.2.0

- Live status UI: top pipeline stepper and per-stage worker panel, driven by on-disk status (persists across restarts).
- Worker viewer: read-only live view of a specialist's session (`alt+w`, `/relay-watch <name>`).
- Background workers: the orchestrator stays responsive while specialists run and gets completion notifications.
- `/relay-pause` and `/relay-resume`; crash-safe `--resume` (stale lock takeover, interrupted workers re-run, counters preserved).
- `/relay-init` (`--refresh`): repo scout agent drafts an evidence-backed AGENTS.md; optional Playwright verifier tooling in `.relay/tools`; `.gitignore`/`relay.config.json` setup; baseline checks.
- README: "Why Relay", "How Relay manages context", quickstart, init docs, verified-vs-unverified notes.

## 0.1.0

- Initial release.
