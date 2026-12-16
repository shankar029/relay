# Doc review (spec and design)

Skipped only when `docReview.enabled` is false or `docReview.allowSkip` is true (human decision); never on change size alone. The harness rejects `docreview_close status=skip` otherwise. A small change still gets one round. Measured on a tiny change: one round each for spec and design cost 11 reviewer calls (~232K tokens, a third of the run); for small changes narrow the lenses with `docReview.lenses` (for example `{"spec":["comprehension","critic"],"design":["readiness","codebase"]}`).

1. `docreview_lenses name=spec|design` returns the lanes. Run them as ONE parallel `relay_subagent` call of `relay-doc-reviewer` (background, one lane each; fresh context, they see only the document).
2. `docreview_consolidate name=<doc>` counts a round (cap `docReview.maxRounds`, default 5, counter `docreview-<doc>`) and merges the lanes. Fix any lane error and re-run it; never treat a missing lens as clean.
3. Classify every finding with `docreview_resolve`: fix / contest with checkable evidence / escalate / decline (minor only). Never lower severity; comprehension gaps are never contested. Gated/supervised: show the findings to the user and let them choose; autonomous: take `fix`, escalate the rest.
4. Re-delegate the accepted findings (spec: `relay-spec-writer`; design: `relay-architect`) and consolidate again. One clean round converges. At the cap, `docreview_close accept` with a reason: ask the user when interactive; in unattended runs re-delegate or accept with the reason recorded in decisions.md.
5. Design only: lenses include readiness and codebase. Afterwards compare design.md to spec.md yourself and send concrete gaps back (counter `design-rounds`, cap 5). Then `relay_approval` for the user.
6. Do not over-specify: accept findings that fix a real gap or contradiction, not stylistic enlargement of the spec.

See `docs/doc-review.md`.
