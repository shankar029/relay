// Per-worker stall / time budget (relay.config.json "stall": {warnMinutes, killMinutes, maxMinutes}; 0 disables a limit).
// A worker is "idle" when it produced no event (tool call, message) for warnMinutes; it is killed (and left re-runnable,
// like /relay-cancel) after killMinutes idle. maxMinutes is a wall-clock warning only: long but active slices are not killed.

export const STALL_DEFAULTS = { warnMinutes: 15, killMinutes: 30, maxMinutes: 90 };

export function stallConfig(config = {}) {
  const s = (config && config.stall) || {};
  const pick = (k) => (Number.isFinite(s[k]) && s[k] >= 0 ? s[k] : STALL_DEFAULTS[k]);
  const c = { warnMinutes: pick("warnMinutes"), killMinutes: pick("killMinutes"), maxMinutes: pick("maxMinutes") };
  if (c.warnMinutes && c.killMinutes && c.killMinutes < c.warnMinutes) c.killMinutes = c.warnMinutes;
  return c;
}

/** Pure: classify a running job. Returns {state: "ok"|"idle"|"overtime"|"kill", idleMin, runMin, label}. */
export function stallState(job, now, cfg) {
  const last = job.lastActivity || job.startedAt || now;
  const idleMin = Math.max(0, (now - last) / 60000);
  const runMin = Math.max(0, (now - (job.startedAt || now)) / 60000);
  const r = (state, label = "") => ({ state, idleMin: Math.floor(idleMin), runMin: Math.floor(runMin), label });
  if (cfg.killMinutes && idleMin >= cfg.killMinutes) return r("kill", `no activity for ${Math.floor(idleMin)}m (limit ${cfg.killMinutes}m)`);
  if (cfg.warnMinutes && idleMin >= cfg.warnMinutes) return r("idle", `idle ${Math.floor(idleMin)}m`);
  if (cfg.maxMinutes && runMin >= cfg.maxMinutes) return r("overtime", `running ${Math.floor(runMin)}m (budget ${cfg.maxMinutes}m)`);
  return r("ok");
}
