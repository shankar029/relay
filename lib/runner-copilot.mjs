// Copilot runner: executes Relay worker agents as `copilot -p` child processes, each in its own worktree.
// Runner contract (shared with the pi host): run({ root, slug, featureDir, config, params, git }) -> { text, results:[{agent, tokens, turns, ok}] }.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { addSliceWorktree, commitSliceLeftovers, mergeSlices, enforceOwnership, removeSliceWorktree } from "./gitflow.mjs";
import { ownedFor } from "./ownership.mjs";
import { matchesAny } from "./policy.mjs";

export const GUARD_FILE = ".github/hooks/relay-guard.json";

/** Parse the `--output-format json` event stream into { text, outputTokens, aiu, premium, model, exitCode }. */
export function parseStream(stdout) {
  const out = { text: "", outputTokens: 0, aiu: 0, premium: 0, model: null, exitCode: null, turns: 0 };
  for (const line of String(stdout).split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    let e; try { e = JSON.parse(line); } catch { continue; }
    const d = e.data || e;
    if (e.type === "assistant.message") {
      out.turns++; out.outputTokens += Number(d.outputTokens || 0); out.model = d.model || out.model;
      if (typeof d.content === "string" && d.content) out.text = d.content;
    } else if (e.type === "session.usage_checkpoint") {
      out.aiu = Number(d.totalNanoAiu ?? out.aiu); out.premium = Number(d.totalPremiumRequests ?? out.premium);
    } else if (e.type === "result") {
      out.exitCode = e.exitCode ?? null;
      if (e.usage?.premiumRequests !== undefined) out.premium = e.usage.premiumRequests;
    }
  }
  return out;
}

/** Hook config that routes every tool call through the guard; written into each worktree and git-excluded. */
export function guardHookConfig(guardScript) {
  const cmd = `node "${guardScript.replace(/\\/g, "/")}"`;
  return { version: 1, hooks: { preToolUse: [{ type: "command", bash: cmd, powershell: cmd, timeoutSec: 15 }] } };
}

export function installGuard(wt, guardScript) {
  const f = path.join(wt, GUARD_FILE);
  if (fs.existsSync(f)) return; // a tracked/installed hook config already routes through the guard
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify(guardHookConfig(guardScript), null, 2));
  try {
    const gd = spawnSync("git", ["rev-parse", "--git-path", "info/exclude"], { cwd: wt, encoding: "utf8" }).stdout.trim();
    const ex = path.resolve(wt, gd);
    fs.mkdirSync(path.dirname(ex), { recursive: true });
    const cur = fs.existsSync(ex) ? fs.readFileSync(ex, "utf8") : "";
    if (!cur.includes(".github/hooks/relay-guard.json")) fs.appendFileSync(ex, `${cur.endsWith("\n") || !cur ? "" : "\n"}.github/hooks/relay-guard.json\n`);
  } catch { /* best effort */ }
}

/** One worker process. Kills the process tree on abort/timeout. */
export function runCopilot({ cwd, agent, task, env = {}, model, timeoutMs = 30 * 60_000, bin = process.env.RELAY_COPILOT_BIN || "copilot", binArgs = [] }) {
  return new Promise((resolve) => {
    const args = [...binArgs, "-p", task, "--agent", agent, "--allow-all-tools", "--no-ask-user", "--output-format", "json"];
    if (model) args.push("--model", model);
    const child = spawn(bin, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32", windowsHide: true, shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(bin) });
    let stdout = "", stderr = "", timedOut = false;
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr = (stderr + d).slice(-8000); });
    const kill = () => { try { if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" }); else process.kill(-child.pid, "SIGKILL"); } catch { /* gone */ } };
    const t = setTimeout(() => { timedOut = true; kill(); }, timeoutMs);
    child.on("error", (e) => { clearTimeout(t); resolve({ ok: false, error: e.message, stdout, stderr }); });
    child.on("close", (code) => { clearTimeout(t); resolve({ ok: code === 0 && !timedOut, code, timedOut, stdout, stderr }); });
  });
}

export function createCopilotRunner({ guardScript, bin, binArgs } = {}) {
  return {
    name: "copilot",
    async run({ root, slug, featureDir, config, params, git }) {
      const tasks = params.tasks || [{ agent: params.agent, task: params.task, slice: params.slice }];
      const tiers = config.tiers || {};
      const results = []; const slices = [];
      const agentsOk = tasks.every((t) => /^relay-[a-z-]+$/.test(String(t.agent)));
      if (!agentsOk) return { text: "error: agent must be a relay-* agent", results };
      if (tasks.length > 1 && tasks.some((t) => t.agent === "relay-implementor") && !params.independent) {
        return { text: "error: parallel implementors need independent=true (disjoint ownership in plan.json); otherwise run them one at a time", results };
      }
      const one = async (t) => {
        let cwd = root; let head = null; let owned = null;
        const impl = t.agent === "relay-implementor" && t.slice;
        if (impl) {
          const wt = addSliceWorktree(root, slug, t.slice);
          cwd = wt.path; head = git(cwd, "rev-parse", "HEAD"); slices.push(t.slice);
          const plan = JSON.parse(fs.readFileSync(path.join(root, featureDir, "plan.json"), "utf8"));
          const sl = plan.slices.find((x) => x.id === t.slice);
          if (!sl) throw new Error(`slice ${t.slice} not in plan.json`);
          owned = ownedFor(root, featureDir, sl, { fixPass: !!t.fixPass });
        }
        if (guardScript) installGuard(cwd, guardScript);
        const env = { RELAY_CHILD: "1", RELAY_ROLE: t.agent, RELAY_SLUG: slug, RELAY_ROOT: root, RELAY_FEATURE: featureDir, ...(owned ? { RELAY_OWNED: JSON.stringify(owned) } : {}) };
        const model = tiers[(config.agentTiers || {})[t.agent]] || undefined;
        const started = Date.now();
        const r = await runCopilot({ cwd, agent: t.agent, task: t.task, env, model, bin, binArgs });
        const s = parseStream(r.stdout);
        let note = "";
        if (impl) {
          commitSliceLeftovers(cwd, t.slice, featureDir);
          const allowed = (f) => matchesAny(owned || ["**"], f) || f.startsWith(`${featureDir}/`);
          const rev = enforceOwnership(cwd, head, allowed);
          if (rev.reverted?.length) note = ` reverted ${rev.reverted.length} out-of-ownership file(s)`;
        }
        results.push({ agent: t.agent, slice: t.slice, tokens: s.outputTokens, turns: s.turns, ok: r.ok });
        return `${t.agent}${t.slice ? `:${t.slice}` : ""}: ${r.ok ? "ok" : `FAILED (${r.timedOut ? "timeout" : r.error || `exit ${r.code}`})`}; ${s.outputTokens} output tokens, ${s.premium} premium req, ${Math.round((Date.now() - started) / 1000)}s${note}${s.text ? `\n  > ${s.text.replace(/\s+/g, " ").slice(0, 300)}` : ""}`;
      };
      const lines = await Promise.all(tasks.map(one));
      if (slices.length) {
        const m = mergeSlices(root, slug, slices);
        lines.push(`merged: ${m.merged.map((x) => x.slice).join(", ") || "none"}${m.conflicts.length ? `; CONFLICTS (worktree kept): ${m.conflicts.map((x) => `${x.slice} [${x.files.join(", ")}]`).join("; ")}` : ""}`);
        for (const s of m.merged.map((x) => x.slice)) { try { removeSliceWorktree(root, slug, s, { deleteBranch: true }); } catch { /* keep for debugging */ } }
      }
      return { text: lines.join("\n"), results };
    },
  };
}
