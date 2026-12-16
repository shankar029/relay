// Optional needs-human notification adapter. Additive: the existing in-session notices always remain.
// Adapters: "orca" (auto-detected host; documented env ORCA_TERMINAL_HANDLE / ORCA_CLI_COMMAND and the
// `worktree set --unread --comment` CLI), a generic user command template, or off. Never blocks, never throws.
import { spawn } from "node:child_process";
import { shq } from "./prs.mjs";

export const EVENTS = ["approval", "question", "escalation", "cap", "pr", "finished", "failed"];

export function notifyConfig(config = {}) {
  const n = config?.notify && typeof config.notify === "object" ? config.notify : {};
  const adapter = ["auto", "orca", "off"].includes(n.adapter) ? n.adapter : "auto";
  const events = Array.isArray(n.events) && n.events.length ? n.events.filter((e) => EVENTS.includes(e)) : EVENTS;
  const timeoutMs = Number.isFinite(n.timeoutMs) && n.timeoutMs > 0 ? n.timeoutMs : 10_000;
  return { adapter, command: typeof n.command === "string" && n.command.trim() ? n.command : null, events, timeoutMs };
}

/** Host detection from documented environment variables only. */
export function detectOrca(env = process.env) {
  const cli = (env.ORCA_CLI_COMMAND || "").trim();
  const inside = !!(env.ORCA_TERMINAL_HANDLE || cli);
  return { inside, cli: cli || "orca" };
}

const vars = (ev) => ({ event: ev.kind, title: ev.title ?? "", message: ev.message ?? "", slug: ev.slug ?? "", cwd: ev.cwd ?? "" });

/** Decide the command line to run, or null if nothing is configured/applicable. */
export function planNotify(ev, config, env = process.env, win = process.platform === "win32") {
  const c = notifyConfig(config);
  if (c.adapter === "off") return { route: "none", reason: "adapter off" };
  if (!c.events.includes(ev.kind)) return { route: "none", reason: `event ${ev.kind} not enabled` };
  const text = `Relay${ev.slug ? ` ${ev.slug}` : ""}: ${ev.title ? `${ev.title}. ` : ""}${ev.message ?? ""}`.replace(/\s+/g, " ").trim().slice(0, 400);
  if (c.command) {
    const cmd = c.command.replace(/\{(event|title|message|slug|cwd)\}/g, (_, k) => shq(vars(ev)[k], win));
    return { route: "command", command: cmd, timeoutMs: c.timeoutMs };
  }
  const o = detectOrca(env);
  if (c.adapter === "orca" || (c.adapter === "auto" && o.inside)) {
    if (c.adapter === "auto" && !o.inside) return { route: "none", reason: "not inside Orca" };
    const cmd = `${o.cli} worktree set --worktree ${shq(`path:${ev.cwd || process.cwd()}`, win)} --unread --comment ${shq(text, win)}`;
    return { route: "orca", command: cmd, timeoutMs: c.timeoutMs };
  }
  return { route: "none", reason: "not inside Orca" };
}

/** Fire-and-forget. `fallback(reason)` runs when nothing was routed or the call failed; the caller keeps its normal notice. */
export function notify(ev, { config = {}, env = process.env, run = defaultRun, fallback = () => {}, win } = {}) {
  let plan;
  try { plan = planNotify(ev, config, env, win); } catch (e) { plan = { route: "none", reason: String(e?.message || e) }; }
  if (plan.route === "none") { try { fallback(plan.reason); } catch { /* ignore */ } return plan; }
  try {
    run(plan.command, plan.timeoutMs, (ok, detail) => { if (!ok) { try { fallback(`${plan.route} failed: ${detail}`); } catch { /* ignore */ } } });
  } catch (e) { try { fallback(`${plan.route} failed: ${e?.message || e}`); } catch { /* ignore */ } }
  return plan;
}

function defaultRun(command, timeoutMs, done) {
  let finished = false;
  const end = (ok, d) => { if (!finished) { finished = true; clearTimeout(t); done(ok, d); } };
  let child;
  try { child = spawn(command, { shell: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true }); } catch (e) { return done(false, String(e?.message || e)); }
  const t = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } end(false, "timeout"); }, timeoutMs);
  if (t.unref) t.unref();
  child.stdout?.resume(); child.stderr?.resume();
  child.on("error", (e) => end(false, String(e?.message || e)));
  child.on("exit", (code) => end(code === 0, `exit ${code}`));
  child.unref?.();
}
