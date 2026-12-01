// Orchestrator watchdog: pure decision logic (no timers, no pi imports).
// The extension feeds it progress timestamps; it says whether to warn, abort+re-inject, or escalate.

export const ORCH_DEFAULTS = { warnMinutes: 2, abortMinutes: 4, modelIdleMinutes: 5, maxRetries: 2 };

export function orchConfig(cfg) {
  const o = (cfg && cfg.orchestrator) || {};
  const num = (v, d) => (typeof v === "number" && v > 0 ? v : d);
  return {
    warnMs: num(o.warnMinutes, ORCH_DEFAULTS.warnMinutes) * 60_000,
    abortMs: num(o.abortMinutes, ORCH_DEFAULTS.abortMinutes) * 60_000,
    modelIdleMs: num(o.modelIdleMinutes, ORCH_DEFAULTS.modelIdleMinutes) * 60_000,
    maxRetries: typeof o.maxRetries === "number" && o.maxRetries >= 0 ? o.maxRetries : ORCH_DEFAULTS.maxRetries,
  };
}

/**
 * s: { now, busy, lastProgress, toolsRunning, wakeAt (ms a worker-finished message was queued, or 0), retries }
 * Returns { action: "ok"|"warn"|"abort"|"escalate", reason }.
 * - A pending wake-up that the orchestrator has not picked up warns at warnMs and aborts at abortMs.
 * - A busy turn with no events and no running tool for modelIdleMs is treated as a hung model request.
 * - After maxRetries aborts without progress, escalate to the human instead of looping.
 */
export function orchDecision(s, c) {
  const wakeAge = s.wakeAt ? s.now - s.wakeAt : 0;
  const idleAge = s.busy && !s.toolsRunning ? s.now - s.lastProgress : 0;
  let hung = "";
  if (s.wakeAt && wakeAge >= c.abortMs && s.now - s.lastProgress >= c.abortMs) hung = `worker finished ${fmt(wakeAge)} ago but the orchestrator has not continued`;
  else if (idleAge >= c.modelIdleMs) hung = `no model output for ${fmt(idleAge)}`;
  if (hung) return s.retries >= c.maxRetries ? { action: "escalate", reason: hung } : { action: "abort", reason: hung };
  if (s.wakeAt && wakeAge >= c.warnMs && s.now - s.lastProgress >= c.warnMs) return { action: "warn", reason: `orchestrator has not consumed the worker result for ${fmt(wakeAge)}` };
  return { action: "ok", reason: "" };
}

export function reinjectPrompt(slug, finished) {
  return `The previous turn was aborted by the Relay watchdog (${finished ? `worker ${finished} finished` : "model call hung"}). Do not wait: call harness_state open (slug ${slug}), read the worker report and state from disk (.ai/${slug}/), and continue the pipeline from the next unfinished step.`;
}

const fmt = (ms) => `${Math.round(ms / 1000)}s`;
