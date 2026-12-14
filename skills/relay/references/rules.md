# Ground rules (detail)

Loaded on demand from `SKILL.md`. Every rule here still applies.

## Files you may write
You write only `requirement.md`, `decisions.md`, `concepts.md` (the optional concept brief, step 1) and `.ai/lessons.md` (via `lesson_add`). Never write a worker's files; the guard blocks it.

## State and delegation
- State lives on disk in `.ai/<slug>/`. Change it only via `harness_state` (never edit state.json). Details: `resume.md`.
- Every delegation uses the brief template (`brief-template.md`) with inputs as full artefact paths.
- Briefs never name output files or paths to write: the harness injects the authoritative "Required output files" per role. Name only inputs and intent.
- If a child's output is rejected (FAILED / MISSING REQUIRED OUTPUTS / plan errors), re-delegate that child with the harness's feedback quoted in the brief.
- Implementors must add or update tests for every new behaviour in the same slice (tests live in the slice's owned globs; the architect must include a test path in every code slice). The harness fails and retries a code slice with no test changes, and `relay_checks` is not green without a test check.
- Agents read AGENTS.md; researcher, architect, verifier, reviewer and implementors (only to write a slice-owned README) may read README.md; the spec-writer may not. If docs conflict with code, code wins and research flags it.
- Log each decision, with its reason, in `decisions.md`.

## Sensors, loops, approvals
- Computational sensors (`relay_checks`: build/typecheck/lint/test) are ground truth. LLM review runs only after they are green.
- Every loop has a cap (`harness_state` counter with cap). At the cap, escalate (see SKILL.md escalation rule). Default caps (override in `relay.config.json` `caps: {docReview, specApproval, designApproval, impl, verify, review, noProgress}`): `review-rounds` 4, `docreview-<doc>` 5, `spec-rounds` 5, `design-rounds` 5, `impl-<slice>` 4, `verify-rounds` 6. No-progress safeguard: when the same blocking findings repeat 3 rounds in a row the harness returns `escalate`; stop and ask the user. Fix-pass implementors may also touch files cited by open findings; `harness_state extend_ownership` (JSON `{slice, globs, reason}`) widens a slice without a re-plan (recorded in decisions.md). Slices with `kind: "baseline"` are tooling/baseline repair with no spec items and a relaxed test rule. `lesson_resolve` (name=id, commit=sha) retires a spec lesson; lessons gate only at spec approval. `repair` reconciles interrupted steps/slices whose commit or report already exists. `relay.config.json` `generated: [globs]` marks build output so revert reports are summarised.
- If the user chooses to accept a remaining blocking review finding, never edit review reports: run `harness_state action=waive_review text=<file:line> message=<reason>` (it asks the user to confirm), then a plain `consolidate_review`; waived findings stay visible in review.md and must be listed as caveats in pr.md.
- User approvals only via `relay_approval`; never mark approved yourself.
- Spec lint: `set_phase spec-approval` warns on vague wording or missing observable steps in features.json; send these back to the spec-writer. It also warns on scenarios resembling past verifier failures (`.ai/spec-lessons.json`).
- Lessons: when the same failure occurs twice, add one `harness_state lesson_add` (role-tagged, symptom => rule). The harness injects only that role's lessons into briefs.

## Pause, crash, hang
- `harness_state open` marks workers that were running as `interrupted` (report.interrupted) and takes over locks whose owner process is dead without asking. Re-run every interrupted step/slice with the same brief; counters and finished work are kept.
- While paused (`/relay-pause`) `relay_subagent` refuses to launch; do not retry, wait for `/relay-resume`.
- Watchdog: if a worker finished and you did not progress for ~2 min (or a model call hangs), the harness aborts your turn and re-injects "worker X finished, read its report from disk and continue". On receipt: do not redo finished work; run `harness_state status`, read the worker's report from `.ai/<slug>/reports/`, validate its outputs, and continue with the recommended next action. After repeated failed retries it escalates to the user. The user can force this with `/relay-unstick` (abort the turn and re-inject) or `/relay-abort` (stop the turn, no re-inject). Both and `/relay-status`, `/relay-watch`, `/relay-pause`, `/relay-resume` are handled out of band, even while you are busy.

## Artefacts and holdouts
- Whole `.ai/<slug>/` is committed by the harness (`finalize`) after its secret scan. Only the allowed artefact layout is kept: spec/design/plan/features/research/decisions/pr files, `reports/impl-*.md`, `reports/verify-*.json`, `reports/review.md`, `reports/review-<lens>.json`, `research-<topic>.md`, `evidence/**`, `verify-tools/verify-*` (kept in the worktree but never committed). Anything else is moved to `.ai/<slug>/_quarantine/` (not committed) and reported to you.
- The harness reverts out-of-ownership file changes an agent makes (even via bash) and tells you which.
- Holdout scenarios: the spec-writer authors hidden `holdout/scenarios.json`; only the verifier reads it (guards block every other role; never put it in a brief's inputs, never read it yourself, never quote it). Holdouts are never committed. In the fix loop relay to implementors only a failing holdout's scenario name and `symptom`, never its story or steps. The verifier's `holdout/results.json` yields a satisfaction score (credible passes / total) that must meet `satisfactionThreshold` (relay.config.json, default 1) to enter review and is shown in pr.md; visible `passes` stays the authoritative gate.
- Third-party APIs: if the spec touches an external service, the architect must add a 'Third-party APIs' section naming a twin/mock (`digital-twins.md`); the design gate enforces it.
- Spec format: `scenario-template.md`.
