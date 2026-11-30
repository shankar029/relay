# Changelog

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
