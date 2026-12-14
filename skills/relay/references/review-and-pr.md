# Implement, verify, code review, PR (detail)

## implement
Per slice in plan order, delegate `relay-implementor`. Parallel only for a wave plan.json proves independent (disjoint files, pinned contracts): put those slices in ONE `parallel` call; the harness gives each its own worktree (sub-branch `relay/<slug>--<slice>`), then merges them back in plan order and marks them `merged`. On a merge conflict that slice stays `failed` with its branch kept: re-delegate it sequentially (`single`). Sequential slices are marked `merged` automatically when they pass. After each slice run `relay_checks`; failure: re-delegate with the output (counter `impl-<slice>`, default cap 4). After merging slices run an integration `relay_checks` (slice worktrees link the feature worktree's node_modules; install there first).

## verify
Delegate `relay-verifier` (spec scenarios). Failures go back to implementors with the evidence; re-verify only the failed items (counter `verify-rounds`, default cap 6). Finish with one full verification pass. `set_phase review` is refused unless every scenario passes with non-empty evidence under `evidence/`.

## review
`relay_checks` (build/typecheck/lint/`sast`/test) must be green first; `requiredChecks` in relay.config.json (default `["test"]`, e.g. add `lint`, `sast`) must be configured in `state.checks` and have run green on the current HEAD or `set_phase review`/`pr` is refused (re-run after any fix).

1. `harness_state review_lenses` returns the lens set (relay.config.json `reviewLenses`, default correctness, security, tests, performance; accessibility auto-added for UI diffs, api-contract for endpoint changes).
2. Run ALL lenses in ONE `parallel` call of `relay-reviewer` tasks with `lane: <lens>` and identical inputs (spec, features, design, plan, diff range; never holdout). Each writes `reports/review-<lens>.json`.
3. `harness_state consolidate_review`: drops findings without a `file:line` citation, de-duplicates by location, writes `reports/review.md` + `review-consolidated.json` and returns `lensesWithBlocking`. The first consolidation is free.
4. Send blocker/major findings to implementors with the exact findings and require a regression test per finding; re-run `relay_checks`; then re-run ONLY `lensesWithBlocking` (parallel, then consolidate again; `text` = comma list of lenses expected). Re-runs are counted by `review-rounds`, default cap 4 (`caps.review`): that many re-runs. `consolidate_review` reports both the consolidation round and `reReviewRounds n/cap`. Re-reviews receive the prior findings automatically.
5. From the 3rd consolidation (the 2nd re-run) NEW `major` findings that were not seen before become non-blocking follow-ups (listed in review.md; put them in pr caveats). Blockers always block.
6. After the last fixes, call `verify_fix` (no text) to list open blockers, have a reviewer re-check ONLY those, then `verify_fix text=[{citation,commit}]` to mark them resolved (free, clears stale lens findings; a re-run lens that re-reports a finding overrides it). A re-run beyond the cap, or the same blockers repeating 3 rounds, is refused/escalated: ask the user, who can `waive_review`.
7. A small feature may use one un-laned `relay-reviewer` writing `reports/review.md`. `set_phase pr` is refused with unconsolidated, stale or blocking lens reports.

## pr
`harness_state pr_draft` (`text` = summary, `name` = title, `symptom` = caveats one per line) writes `pr.md` deterministically (traceability, checks, verification, review, `gh pr create` command shown not run). It refuses summary/caveat lines that state a tally ("16/16 checks") without citing an evidence file path. Then `harness_state finalize`: secret scan, commits `.ai/<slug>/` on the feature branch, sets state done. `set_phase done` is refused. Then `relay_pr plan` and `relay_pr open` (final step): the harness asks the user, pushes only `relay/<slug>` and opens one PR per repo with `gh`, cross-linked, URLs in `state.prs`. Skip it if config `pr.auto` is false or the user declines; `pr.md` stays. Never run `git push` or `gh pr create` yourself. Supervised autonomy: also get `relay_approval pr` before done.
