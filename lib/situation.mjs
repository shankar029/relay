// Situational awareness for the orchestrator: a compact, deterministic snapshot of the run and the single
// recommended next action. Pure: callers pass state, plan, jobs and the gate problems for the next phase.
import { PHASES } from "./state.mjs";

const HINT = {
  baseline: "run relay_checks on the untouched repo, record state.checks",
  requirement: "write requirement.md (verbatim + clarifications); size the work",
  research: "delegate relay-researcher (parallel lanes if large), merge_research, ask the clarifying questions",
  spec: "delegate relay-spec-writer, then run the spec doc-review loop",
  "spec-approval": "relay_approval spec",
  design: "delegate relay-architect, validate plan.json",
  "design-review": "run the design doc-review loop, compare design.md with spec.md, then relay_approval design",
  "design-approval": "relay_approval design",
  implement: "delegate relay-implementor for the pending slices, relay_checks after each",
  verify: "delegate relay-verifier; send failures to implementors with the evidence",
  review: "relay_checks green, review_lenses, parallel relay-reviewer, consolidate_review",
  pr: "pr_draft, finalize, relay_pr plan/open",
  done: "nothing left",
};

const secs = (ms) => `${Math.max(0, Math.round(ms / 1000))}s`;

/**
 * input: { state, plan, jobs, now, next: {phase, problems[]}, batches: [{id, desc, startedAt}], wake: string, stall: {warnMs} , prsOpen }
 * returns { phase, summary..., next: {kind, text}, text } where `text` is the rendered snapshot.
 */
export function situation({ state, plan = null, jobs = [], now = Date.now(), next = null, batches = [], wake = "", autonomy = "gated", prsOpen = false }) {
  const phase = state.phase;
  const nextPhase = PHASES[PHASES.indexOf(phase) + 1] || null;
  const running = jobs.filter((j) => j.status === "running");
  const stalled = running.filter((j) => j.stalled);
  const workers = running.map((j) => ({ label: j.label, phase: j.phase, elapsed: secs(now - j.startedAt), tools: j.tools, stalled: j.stalled || undefined }));
  const slices = {};
  for (const sl of plan?.slices || []) slices[sl.id] = state.slices?.[sl.id]?.status || "pending";
  const steps = Object.entries(state.steps || {}).filter(([, s]) => s.status !== "done").map(([k, s]) => `${k}:${s.status}`);
  const interrupted = [
    ...Object.entries(state.steps || {}).filter(([, s]) => s.status === "interrupted").map(([k]) => `step:${k}`),
    ...Object.entries(state.slices || {}).filter(([, s]) => s.status === "interrupted").map(([k]) => `slice:${k}`),
  ];
  const failedSlices = Object.entries(slices).filter(([, s]) => s === "failed").map(([k]) => k);
  const pendingSlices = Object.entries(slices).filter(([, s]) => s !== "merged").map(([k]) => k);
  const counters = Object.entries(state.counters || {}).filter(([k, c]) => !k.startsWith("failure:") && c && typeof c.cap === "number").map(([k, c]) => ({ name: k, count: c.count, cap: c.cap, exhausted: c.count >= c.cap }));
  const approvals = Object.entries(state.approvals || {}).filter(([, v]) => v === "pending").map(([k]) => k);
  const questions = state.pendingQuestions || [];
  const blockers = next?.problems || [];
  const exhausted = counters.filter((c) => c.exhausted && /^(impl-|verify-rounds|spec-rounds|design-rounds|review-rounds|docreview-)/.test(c.name));

  // Decision order: safety first, then waiting, then work. The first matching rule is the recommendation.
  let rec;
  if (state.paused) rec = { kind: "wait", text: "Run is paused. Do not launch anything; wait for /relay-resume." };
  else if (batches.length) rec = { kind: "wait", text: `Background batch running (${batches.map((b) => `${b.id}: ${b.desc} ${secs(now - b.startedAt)}`).join("; ")}). Do not start the next step; answer the user from this snapshot.` };
  else if (wake) rec = { kind: "consume", text: `Worker result not yet consumed (${wake}). Read the report from disk, validate outputs, then continue.` };
  else if (running.length && !stalled.length) rec = { kind: "wait", text: `${running.length} worker(s) running (${running.map((j) => j.label).join(", ")}). Wait for completion; answer status questions from this snapshot.` };
  else if (stalled.length) rec = { kind: "decide-stall", text: `Stalled worker(s): ${stalled.map((j) => `${j.label} (${j.stalled})`).join("; ")}. Let the watchdog kill them or relay_jobs cancel; then re-run the step.` };
  else if (interrupted.length) rec = { kind: "rerun", text: `Re-run interrupted work with the same brief: ${interrupted.join(", ")}.` };
  else if (questions.length) rec = { kind: "ask-human", text: `Ask the user the ${questions.length} pending question(s) (harness_state question/answer).` };
  else if (approvals.length) rec = { kind: autonomy === "autonomous" ? "approve" : "wait-human", text: autonomy === "autonomous" ? `Call relay_approval for: ${approvals.join(", ")} (auto-approves).` : `Waiting on the human approval: ${approvals.join(", ")}.` };
  else if (exhausted.length) rec = { kind: "escalate", text: `Loop cap reached (${exhausted.map((c) => `${c.name} ${c.count}/${c.cap}`).join(", ")}). Stop and escalate to the user with a summary (they may waive_review or raise the cap).` };
  else if (phase === "done") rec = { kind: prsOpen ? "idle" : "pr", text: prsOpen ? "Feature done and PRs recorded. Report to the user." : "Feature done. relay_pr plan/open if not yet opened, else report to the user." };
  else if (phase === "implement" && failedSlices.length) rec = { kind: "redelegate", text: `Re-delegate failed slice(s) with the harness feedback (sequential): ${failedSlices.join(", ")}.` };
  else if (phase === "implement" && pendingSlices.length) rec = { kind: "delegate", text: `Delegate pending slice(s) in plan order (parallel only for a proven independent wave): ${pendingSlices.join(", ")}.` };
  else if (nextPhase && next && !blockers.length) rec = { kind: "advance", text: `Phase work looks complete: harness_state set_phase ${nextPhase}.` };
  else rec = { kind: "work", text: `Do the ${phase} work: ${HINT[phase] || phase}.${blockers.length ? ` Gate to ${nextPhase} is blocked by ${blockers.length} problem(s).` : ""}` };

  const snap = {
    slug: state.slug, phase, nextPhase, paused: !!state.paused, autonomy,
    workers, batches: batches.map((b) => ({ id: b.id, desc: b.desc, elapsed: secs(now - b.startedAt) })),
    slices, openSteps: steps, interrupted, counters, approvals, questions: questions.length,
    unconsumedWake: wake || null, stalled: stalled.map((j) => j.label), gateBlockers: blockers.slice(0, 8), followUps: state.followUps || undefined,
    usage: { calls: state.usage?.subagentCalls || 0, tokens: state.usage?.tokens || 0 },
    next: rec,
  };
  snap.text = render(snap);
  return snap;
}

function render(s) {
  const L = [`RELAY SITUATION (${s.slug}) phase=${s.phase}${s.paused ? " PAUSED" : ""} autonomy=${s.autonomy}`];
  L.push(`running: ${s.workers.length ? s.workers.map((w) => `${w.label} ${w.elapsed}${w.stalled ? ` [${w.stalled}]` : ""}`).join("; ") : "none"}${s.batches.length ? ` | batches: ${s.batches.map((b) => `${b.id} ${b.elapsed}`).join(", ")}` : ""}`);
  if (Object.keys(s.slices).length) L.push(`slices: ${Object.entries(s.slices).map(([k, v]) => `${k}=${v}`).join(", ")}`);
  if (s.interrupted.length) L.push(`interrupted: ${s.interrupted.join(", ")}`);
  const hot = s.counters.filter((c) => c.count > 0);
  if (hot.length) L.push(`loops: ${hot.map((c) => `${c.name} ${c.count}/${c.cap}`).join(", ")}`);
  if (s.approvals.length || s.questions) L.push(`pending human: approvals=[${s.approvals.join(",")}] questions=${s.questions}`);
  if (s.unconsumedWake) L.push(`UNCONSUMED worker result: ${s.unconsumedWake}`);
  if (s.nextPhase) L.push(`gate to ${s.nextPhase}: ${s.gateBlockers.length ? `BLOCKED: ${s.gateBlockers.join(" | ")}` : "open"}`);
  L.push(`usage: ${s.usage.calls} calls, ${s.usage.tokens} tokens`);
  L.push(`NEXT [${s.next.kind}]: ${s.next.text}`);
  return L.join("\n");
}
