// Host-neutral Relay tool handlers (single-repo features). Used by the MCP server; no host UI or process APIs.
// Every handler returns a string; failures are "error: ..." strings. Gates reuse lib/gates, lib/state, lib/caps etc.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validate } from "./jsonschema.mjs";
import * as S from "./state.mjs";
import { phaseProblems } from "./gates.mjs";
import { phaseRequires } from "./policy.mjs";
import { capsOf, capFor } from "./caps.mjs";
import { situation } from "./situation.mjs";
import { ensureWorktree, excludeHarnessFiles, findWorktree, branchFor } from "./worktree.mjs";
import { requiredApprovals, autonomyLevel } from "./autonomy.mjs";
import { addUsage, budgetProblem, forecastCalls, extraCalls, extendBudget, withExtra } from "./budget.mjs";
import { commitArtefacts } from "./gitflow.mjs";
import { scanText } from "./secrets.mjs";
import * as RG from "./regression.mjs";
import { runShell } from "./init.mjs";

export const RELAY_HOME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const schema = (n) => readJson(path.join(RELAY_HOME, "schemas", `${n}.schema.json`));
const git = (cwd, ...a) => execFileSync("git", a, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

export function loadConfig(cwd) {
  for (const base of [cwd, RELAY_HOME]) {
    const f = path.join(base, "relay.config.json");
    if (fs.existsSync(f)) { try { return readJson(f); } catch { return {}; } }
  }
  return {};
}

/**
 * ctx: { cwd, env?, ask?(title,message)->Promise<boolean|null>, runner? }
 * Active feature is tracked in `self.slug`/`self.root`; RELAY_SLUG/RELAY_ROOT env pre-select it (children).
 */
export function createHandlers({ cwd, env = process.env, ask = null, runner = null } = {}) {
  const self = { slug: env.RELAY_SLUG || undefined, root: env.RELAY_ROOT || undefined };
  const rootDir = () => self.root || cwd;
  const fdir = () => `.ai/${self.slug}`;
  const stateFile = (r = rootDir()) => path.join(r, fdir(), "state.json");

  const withState = (fn) => {
    const { state, errors } = S.loadState(stateFile(), schema("state"));
    if (!state) throw new Error(`state.json invalid: ${errors.join("; ")}`);
    const r = fn(state);
    S.saveState(stateFile(), state, schema("state"));
    return r;
  };
  const gateSchemas = () => ({ features: schema("features"), plan: schema("plan"), holdout: schema("holdout"), holdoutResults: schema("holdout-results") });
  const head = (r = rootDir()) => { try { return git(r, "rev-parse", "HEAD"); } catch { return null; } };
  const problemsFor = (phase, st, headSha) => {
    const cfg = loadConfig(rootDir());
    return phaseProblems({
      phase, cwd: rootDir(), featureDir: fdir(), state: st, schemas: gateSchemas(), threshold: typeof cfg.satisfactionThreshold === "number" ? cfg.satisfactionThreshold : 1,
      requiredApprovals: requiredApprovals(cfg), requiredChecks: Array.isArray(cfg.requiredChecks) ? cfg.requiredChecks : ["test"], head: headSha,
    });
  };

  function snapshot() {
    const st = readJson(stateFile());
    let plan = null; try { plan = readJson(path.join(rootDir(), fdir(), "plan.json")); } catch { /* no plan yet */ }
    return situation({ state: st, plan, autonomy: autonomyLevel(loadConfig(rootDir())) , prsOpen: Object.keys(st.prs || {}).length > 0 });
  }

  const harnessState = async (p) => {
    const a = p.action;
    if (a === "init") {
      if (!p.slug || !p.requirement) return "error: slug and requirement required";
      let wt = null;
      if (p.worktree !== false) {
        try { wt = ensureWorktree(cwd, p.slug, { base: p.base }); excludeHarnessFiles(wt.path); } catch (e) { return `error: cannot create worktree (use worktree=false to run in place): ${e.message}`; }
      }
      const r = wt ? wt.path : cwd;
      self.slug = p.slug; self.root = r;
      if (fs.existsSync(stateFile(r))) { self.slug = undefined; self.root = undefined; return "error: feature already exists; use open"; }
      fs.mkdirSync(path.join(r, fdir(), "evidence"), { recursive: true });
      fs.mkdirSync(path.join(r, fdir(), "reports"), { recursive: true });
      const worktree = wt ? { path: wt.path, branch: wt.branch, base: wt.base, ...(wt.baseSha ? { baseSha: wt.baseSha } : {}) } : undefined;
      S.saveState(stateFile(r), S.newState({ slug: p.slug, requirement: p.requirement, worktree }), schema("state"));
      const lessons = path.join(r, ".ai", "lessons.md");
      if (!fs.existsSync(lessons) && fs.existsSync(path.join(RELAY_HOME, "templates", "lessons.md"))) fs.copyFileSync(path.join(RELAY_HOME, "templates", "lessons.md"), lessons);
      return wt ? `initialised ${fdir()} in worktree ${wt.path} (branch ${wt.branch}, ${wt.created ? "created" : "re-attached"}). ALL feature files live there: use absolute paths under ${wt.path}.` : `initialised ${fdir()} in place at ${r}`;
    }
    if (a === "open") {
      const found = p.slug ? findWorktree(cwd, p.slug) : null;
      const r = found ? found.path : cwd;
      self.slug = p.slug; self.root = r;
      if (!fs.existsSync(stateFile(r))) { self.slug = undefined; self.root = undefined; return `error: no .ai/${p.slug}/state.json in ${r}${found ? "" : ` (no worktree on branch ${branchFor(p.slug)})`}`; }
      return `${snapshot().text ?? JSON.stringify(snapshot())}\nroot: ${r}`;
    }
    if (!self.slug) return "error: no active feature (init or open first)";
    if (a === "get") return JSON.stringify(readJson(stateFile()), null, 2);
    if (a === "status") { const s = snapshot(); return s.text ?? JSON.stringify(s, null, 2); }
    return withState((st) => {
      switch (a) {
        case "set_phase": {
          if (!S.PHASES.includes(p.phase)) throw new Error(`unknown phase ${p.phase}`);
          if (p.phase === "done") throw new Error("use action=finalize to finish the run");
          const miss = phaseRequires(p.phase, fdir()).filter((f) => !fs.existsSync(path.join(rootDir(), f)));
          if (miss.length) throw new Error(`cannot enter ${p.phase}: missing ${miss.join(", ")}. Re-run the producing worker.`);
          const probs = problemsFor(p.phase, st, head());
          if (probs.length) throw new Error(`cannot enter ${p.phase}:\n- ${probs.join("\n- ")}`);
          st.phase = p.phase;
          return `phase=${p.phase}`;
        }
        case "step":
          if (p.status === "running") S.beginStep(st, p.name, { agent: p.agent }); else S.finishStep(st, p.name, { status: p.status });
          return `step ${p.name} ${p.status}`;
        case "counter": {
          const caps = capsOf(loadConfig(rootDir()));
          const r = S.bump(st, p.name, p.cap ?? capFor(p.name, caps));
          return `${p.name}: ${r.count}/${r.cap}${r.exceeded ? " CAP EXCEEDED: escalate to the user" : ""}`;
        }
        case "checks": st.checks = { ...st.checks, ...p.commands }; return "checks saved";
        case "question": st.pendingQuestions.push(p.text); return "question queued";
        case "answer": st.pendingQuestions = st.pendingQuestions.filter((q) => q !== p.text && !String(q).includes(String(p.text))); return "question cleared";
        case "artifact": st.artifacts[p.name] = { path: p.path.split(path.sep).join("/"), sha256: S.sha256File(path.join(rootDir(), p.path)) }; return `artifact ${p.name} recorded`;
        case "pr_record":
          if (!p.text || !/^https?:\/\//.test(p.text)) throw new Error("text must be the PR URL (http/https)");
          st.prs = { ...(st.prs || {}), [p.name || "_"]: { url: p.text, branch: st.worktree?.branch, at: new Date().toISOString() } };
          return `recorded PR: ${p.text}`;
        case "budget_forecast": {
          let sl = 1; try { sl = readJson(path.join(rootDir(), fdir(), "plan.json")).slices.length; } catch { /* no plan */ }
          const need = forecastCalls({ slices: sl, repos: 1 }); const cap = withExtra(loadConfig(rootDir()).budget || {}, extraCalls(path.join(rootDir(), fdir()))).maxSubagentCalls;
          return `forecast ~${need} subagent calls (${sl} slice(s)); used ${st.usage?.subagentCalls || 0}; cap ${cap ?? "none"}`;
        }
        case "budget_extend": { const n = Number(p.count); if (!(n > 0)) throw new Error("count (>0) required"); return `budget extended by ${n}; total ${extendBudget(path.join(rootDir(), fdir()), n)}`; }
        case "finalize": {
          if (st.phase !== "pr") throw new Error(`finalize requires phase=pr (now ${st.phase})`);
          const probs = problemsFor("done", st, head());
          if (probs.length) throw new Error(`cannot finalize:\n- ${probs.join("\n- ")}`);
          st.phase = "done";
          return "__finalize__";
        }
      }
      throw new Error(`unknown or unsupported action ${a} on this host`);
    });
  };

  const harnessStateTop = async (p) => {
    let out;
    try { out = await harnessState(p); } catch (e) { return `error: ${e.message}`; }
    if (out !== "__finalize__") return out;
    const c = commitArtefacts(rootDir(), fdir(), `relay: ${self.slug} artefacts`);
    if (!c.ok) { withState((st) => { st.phase = "pr"; }); return `finalize refused: ${c.error}`; }
    return "finalized: phase=done, artefacts committed. Push relay/" + self.slug + " and open the PR by whatever means this repo supports, then record it with action=pr_record.";
  };

  const relayApproval = async (p) => {
    if (!self.slug) return "error: no active feature";
    if (autonomyLevel(loadConfig(rootDir())) === "autonomous") { withState((st) => { st.approvals[p.name] = "approved"; }); return `${p.name}: AUTO-APPROVED (autonomy=autonomous; no human reviewed this).`; }
    if (!ask) {
      if (p.decision === "approved" || p.decision === "rejected") { withState((st) => { st.approvals[p.name] = p.decision; }); return `${p.name}: ${p.decision} (recorded from the orchestrator's report of the user's answer; this host cannot verify it)`; }
      return `error: no interactive channel here. Ask the user with your ask tool (show ${p.name} and the options), then call relay_approval again with decision="approved" or "rejected".`;
    }
    const ok = await ask(`Approve ${p.name}?`, p.message);
    if (ok === null || ok === undefined) return "error: the user did not answer; ask them in chat";
    withState((st) => { st.approvals[p.name] = ok ? "approved" : "rejected"; });
    return ok ? `${p.name}: approved` : `${p.name}: rejected; ask the user for feedback and loop`;
  };

  const relayChecks = async (p = {}) => {
    if (!self.slug) return "error: no active feature";
    const r0 = rootDir();
    const st0 = readJson(stateFile());
    const cmds = Object.keys(st0.checks || {}).length ? st0.checks : (loadConfig(r0).checks || {});
    const names = Object.keys(cmds).filter((n) => !p.only || p.only.includes(n));
    if (!names.length) return "error: no checks configured (harness_state action=checks commands={...})";
    const h = head(r0);
    const untouched = st0.worktree?.baseSha && h === st0.worktree.baseSha;
    const record = p.baseline || (untouched && !RG.loadBaselineChecks(path.join(r0, fdir())));
    const results = {}; const rows = []; const baseRec = {};
    for (const n of names) {
      const base = RG.loadBaselineChecks(path.join(r0, fdir()))?.checks?.[n];
      const reruns = record ? 0 : Math.max(0, Number(loadConfig(r0).checkReruns ?? 2));
      const res = await RG.runWithReruns(async () => { const r = await runShell(cmds[n], { cwd: r0, timeoutMs: 10 * 60_000 }); return { ok: r.status === 0, r }; }, reruns);
      const status = record ? (res.first.ok ? "pass" : "fail") : RG.classify({ ok: res.first.ok, reruns: res.again, baseline: base });
      const out = `${res.first.r.stdout || ""}${res.first.r.stderr || ""}`;
      fs.writeFileSync(path.join(r0, fdir(), "evidence", `checks-${n}.log`), `# RESULT: ${RG.blocks(status) ? "FAIL" : "PASS"}\n# status: ${status}\n# head: ${h}\n$ ${cmds[n]}\n${out}`);
      results[n] = { ok: !RG.blocks(status), head: h, status, at: new Date().toISOString() };
      baseRec[n] = { ok: res.first.ok, digest: RG.digest(out), head: h };
      rows.push(`${n}: ${status}`);
    }
    if (record) { try { RG.saveBaselineChecks(path.join(r0, fdir()), st0.worktree?.baseSha || h, baseRec); } catch { /* best effort */ } }
    withState((st) => { st.checks = { ...st.checks, ...cmds }; st.checkResults = { ...st.checkResults, ...results }; });
    return `${record ? "BASELINE recorded. " : ""}${rows.join("; ")}`;
  };

  const secretScan = async (p = {}) => {
    const r0 = rootDir();
    const base = self.slug && readJson(stateFile()).worktree?.baseSha;
    let diff = ""; try { diff = git(r0, "diff", base ? `${base}...HEAD` : "HEAD~1"); } catch { try { diff = git(r0, "diff", "HEAD"); } catch { /* nothing */ } }
    const hits = scanText(p.text ?? diff);
    return hits.length ? `error: ${hits.length} potential secret(s): ${hits.map((h) => `${h.rule}@${h.line}`).join(", ")}` : "clean";
  };

  /** Post-worker on-disk checks: revert out-of-ownership edits and lint evidence. */
  const postcheck = async (p = {}) => {
    const { enforceOwnership } = await import("./gitflow.mjs");
    const r0 = p.dir || rootDir();
    const { matchesAny } = await import("./policy.mjs");
    const owned = p.owned || ["**"];
    const out = enforceOwnership(r0, p.head, (f) => matchesAny(owned, f));
    return JSON.stringify(out);
  };

  const subagent = async (p) => {
    if (!runner) return "error: no runner configured on this host";
    if (!self.slug) return "error: no active feature";
    const st = readJson(stateFile());
    const bp = budgetProblem(st, withExtra(loadConfig(rootDir()).budget || {}, extraCalls(path.join(rootDir(), fdir()))), (p.tasks || [1]).length);
    if (bp) return `error: ${bp}`;
    const res = await runner.run({ root: rootDir(), slug: self.slug, featureDir: fdir(), config: loadConfig(rootDir()), params: p, git });
    withState((s) => { for (const r of res.results || []) addUsage(s, r.agent, { tokens: r.tokens || 0, turns: r.turns || 0 }); });
    return res.text;
  };

  return { self, harnessState: harnessStateTop, relayApproval, relayChecks, secretScan, postcheck, subagent, snapshot, validate };
}
