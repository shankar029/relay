import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";
// @ts-ignore plain ESM helpers (see lib/)
import { validate } from "../../lib/jsonschema.mjs";
// @ts-ignore
import { checkWrite, bashConfinementProblem, checkRead, matchesAny, requiredOutputs, phaseRequires, testGate } from "../../lib/policy.mjs";
// @ts-ignore
import * as S_ from "../../lib/state.mjs";
// @ts-ignore
import { checkPlan } from "../../lib/plan.mjs";
import * as WS from "../../lib/workspace.mjs";
import { readMarker } from "../../lib/workspace.mjs";
// @ts-ignore
import { lessonsFor, addLesson } from "../../lib/lessons.mjs";
// @ts-ignore
import { scanText, maskText } from "../../lib/secrets.mjs";
// @ts-ignore
import { ensureWorktree, findWorktree, excludeHarnessFiles, branchFor, repoTop } from "../../lib/worktree.mjs";
// @ts-ignore
import { phaseProblems, renderPr, uncitedClaims, evidenceWarnings } from "../../lib/gates.mjs";
// @ts-ignore
import { holdoutAccessProblem, holdoutResultProblems } from "../../lib/holdout.mjs";
// @ts-ignore
import { loadLessons, recordLessons, resolveLesson } from "../../lib/speclessons.mjs";
import { capsOf, capFor, noProgress } from "../../lib/caps.mjs";
import { addExtension, ownedFor } from "../../lib/ownership.mjs";
import { reconcile, matchQuestion } from "../../lib/repair.mjs";
import { summarizeReverts } from "../../lib/generated.mjs";
import * as RG from "../../lib/regression.mjs";
import { autonomyLevel, requiredApprovals } from "../../lib/autonomy.mjs";
import { addUsage, budgetProblem, budgetWarning, forecastCalls, extraCalls, extendBudget, withExtra } from "../../lib/budget.mjs";
import { stallConfig, stallState } from "../../lib/stall.mjs";
import { orchConfig, orchDecision, reinjectPrompt as orchReinject } from "../../lib/orchwatch.mjs";
import { situation } from "../../lib/situation.mjs";
import * as DR from "../../lib/docreview.mjs";
import { laneProblem, reviewLenses, mergeResearch, consolidateReview, addWaiver, reviewRerun, reviewChangedFiles, openBlocking, resolveFindings, priorReviewBrief, LENS_CHECKLISTS } from "../../lib/fanout.mjs";
// @ts-ignore
import { stashPartialWork, saveWip, restoreWip, enforceOwnership, quarantineStrays, commitArtefacts, addSliceWorktree, commitSliceLeftovers, mergeSlices, removeSliceWorktree, changedSince } from "../../lib/gitflow.mjs";
const S: any = S_;
import { RELAY_HOME, loadAgents, runAgent, mapLimit } from "./run.ts";
import { WatchView } from "./watch.ts";
// @ts-ignore plain ESM helper
import * as I_ from "../../lib/init.mjs";
import * as WI from "../../lib/wsinit.mjs";
// @ts-ignore plain ESM helper
import * as PR from "../../lib/prs.mjs";
const I: any = I_;
// @ts-ignore plain ESM helper
import { runtimeDir, readJobs, writeJobs, upsertJob, reconcileJobs, applyEvent, buildSnapshot, renderTop, renderBottom, discoverFeatures, ownFeature, readLogLines } from "../../lib/status.mjs";
// @ts-ignore plain ESM helper
import { listWorktrees } from "../../lib/worktree.mjs";
import { notify as hostNotify } from "../../lib/notify.mjs";

// Additive needs-human routing (optional adapter, never blocks); the in-session notice is unchanged.
const humanNotify = (cwd: string, kind: string, title: string, message: string, slugName?: string, ui?: any) => {
  try { hostNotify({ kind, title, message, slug: slugName, cwd }, { config: configOf(cwd), fallback: () => {} }); } catch { /* never block */ }
};

function defaultBranch(cwd: string): string {
  try { return git(cwd, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"); } catch { /* no remote */ }
  try {
    const top = git(cwd, "worktree", "list", "--porcelain").split("\n").find((l) => l.startsWith("branch "));
    if (top) return top.replace("branch refs/heads/", "").trim();
  } catch { /* none */ }
  return "main";
}

const readJson = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
const schema = (n: string) => readJson(path.join(RELAY_HOME, "schemas", `${n}.schema.json`));
const text = (t: string, details: unknown = {}) => ({ content: [{ type: "text" as const, text: t }], details });
const posix = (p: string) => p.split(path.sep).join("/");
const gateSchemas = () => ({ features: schema("features"), plan: schema("plan"), holdout: schema("holdout"), holdoutResults: schema("holdout-results") });
// relay.config.json "satisfactionThreshold" (0..1): minimum holdout pass fraction to enter review. Default 1 (all must pass).
const cfgBases = (cwd: string): string[] => { const m = readMarker(cwd); return m?.root ? [cwd, m.root, RELAY_HOME] : [cwd, RELAY_HOME]; };
const satThreshold = (cwd: string): number => {
  for (const base of cfgBases(cwd)) {
    const f = path.join(base, "relay.config.json");
    if (fs.existsSync(f)) { try { const v = readJson(f).satisfactionThreshold; return typeof v === "number" ? v : 1; } catch { return 1; } }
  }
  return 1;
};

// relay.config.json "requiredChecks": checks that must have run green on the current HEAD before review (default: test).
const requiredChecks = (cwd: string): string[] => {
  for (const base of cfgBases(cwd)) {
    const f = path.join(base, "relay.config.json");
    if (fs.existsSync(f)) { try { const v = readJson(f).requiredChecks; return Array.isArray(v) ? v.map(String) : ["test"]; } catch { return ["test"]; } }
  }
  return ["test"];
};
const headOf = (cwd: string): string | null => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim(); } catch { return null; } };

const budgetOf = (cwd: string): any => {
  for (const base of cfgBases(cwd)) {
    const f = path.join(base, "relay.config.json");
    if (fs.existsSync(f)) { try { return readJson(f).budget || {}; } catch { return {}; } }
  }
  return {};
};

const configOf = (cwd: string): any => {
  for (const base of cfgBases(cwd)) {
    const f = path.join(base, "relay.config.json");
    if (fs.existsSync(f)) { try { return readJson(f); } catch { return {}; } }
  }
  return {};
};

// Required checks + staleness: per repo (keys "<repo>:<check>", each against its own HEAD) in workspace features.
const checkGate = (cwd: string, st: any) => {
  const repos = Object.keys(st.workspace?.repos || {});
  if (!repos.length) return { required: requiredChecks(cwd), head: headOf(cwd), extra: [] as string[] };
  return { required: WS.requiredWorkspaceChecks(repos, requiredChecks(cwd)), head: null, extra: WS.checkStaleness(cwd, st, repos, requiredChecks(cwd)) as string[] };
};

const IS_CHILD = process.env.RELAY_CHILD === "1";
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

export default function (pi: ExtensionAPI) {
  let slug: string | undefined = IS_CHILD ? process.env.RELAY_FEATURE : undefined;
  const role = IS_CHILD ? process.env.RELAY_ROLE || "unknown" : "relay";
  const owned: string[] = IS_CHILD && process.env.RELAY_OWNED ? JSON.parse(process.env.RELAY_OWNED) : [];

  // Feature worktree (parent only). Children always run with cwd = the worktree.
  let root: string | undefined;
  const rootOf = (ctx: any): string => root ?? ctx.cwd ?? process.cwd();
  const featureDir = () => `.ai/${slug}`;
  const stateFile = (cwd: string) => path.join(cwd, featureDir(), "state.json");
  const withState = (cwd: string, fn: (st: any) => unknown) => {
    const { state, errors } = S.loadState(stateFile(cwd), schema("state"));
    if (!state) throw new Error(`state.json invalid: ${errors.join("; ")}`);
    const r = fn(state);
    S.saveState(stateFile(cwd), state, schema("state"));
    return r;
  };

  // ---- Enforcement: tool_call guard (parent: once a feature is active; children: always) ----
  pi.on("tool_call", async (event: any, ctx: any) => {
    if (!slug) return undefined;
    const input = event.input || {};
    const cwd = rootOf(ctx);
    if (event.toolName === "write" || event.toolName === "edit") {
      const rel = posix(path.relative(cwd, path.resolve(cwd, String(input.path || ""))));
      const why = (checkWrite as any)({ role, rel, featureDir: featureDir(), owned });
      if (why) return { block: true, reason: `relay guard (${role}): cannot write ${rel}: ${why}` };
    }
    if (event.toolName === "read") {
      const why = (checkRead as any)({ role, rel: posix(String(input.path || "")) });
      if (why) return { block: true, reason: `relay guard: ${why}` };
    }
    if (["bash", "grep", "find", "ls"].includes(event.toolName)) {
      const why = (holdoutAccessProblem as any)(role, JSON.stringify(input));
      if (why) return { block: true, reason: `relay guard: ${why}` };
    }
    if (event.toolName === "bash") {
      const cmd = String(input.command || "");
      const esc = (bashConfinementProblem as any)(cmd, cwd);
      if (esc) return { block: true, reason: `relay guard: bash write confinement: ${esc}` };
      if (/\bgit\s+push\b/.test(cmd)) return { block: true, reason: "relay guard: git push is not allowed" };
      if (/\bgit\s+commit\b/.test(cmd) && role !== "relay-implementor") {
        return { block: true, reason: `relay guard: ${role} may not commit` };
      }
    }
    return undefined;
  });

  if (IS_CHILD) {
    if (role === "relay-verifier") registerSetPasses();
    return; // workers get no orchestration tools, so they cannot spawn sub-agents
  }

  // ---- Verifier-only tool ----
  function registerSetPasses() {
    pi.registerTool({
      name: "relay_set_passes",
      label: "Set passes",
      description: "Record a scenario result in features.json. passes=true requires existing, non-empty evidence files under the feature's evidence/ dir.",
      parameters: Type.Object({
        item: Type.String({ description: "features.json item name" }),
        scenario: Type.String({ description: "scenario name" }),
        passes: Type.Boolean(),
        evidence: Type.Optional(Type.Array(Type.String(), { description: "evidence paths relative to the repo root" })),
      }),
      async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
        const cwd = ctx.cwd || process.cwd();
        const file = path.join(cwd, featureDir(), "features.json");
        const data = readJson(file);
        const item = data.items.find((i: any) => i.name === p.item);
        const sc = item?.scenarios.find((s: any) => s.name === p.scenario);
        if (!sc) return text(`error: unknown item/scenario ${p.item}/${p.scenario}`);
        const evidence: string[] = p.evidence || [];
        if (p.passes) {
          const evDir = `${featureDir()}/evidence/`;
          const bad = evidence.filter((e) => {
            const rel = posix(e);
            const abs = path.join(cwd, rel);
            return !rel.startsWith(evDir) || !fs.existsSync(abs) || fs.statSync(abs).size === 0;
          });
          if (!evidence.length || bad.length) {
            return text(`refused: passes=true needs existing non-empty files under ${evDir}. ${bad.length ? `Bad: ${bad.join(", ")}` : "No evidence given."}`);
          }
        }
        sc.passes = !!p.passes;
        sc.evidence = evidence;
        item.passes = item.scenarios.every((s: any) => s.passes);
        const errs = validate(schema("features"), data);
        if (errs.length) return text(`refused: features.json would be invalid: ${errs.join("; ")}`);
        S.writeFileAtomic(file, JSON.stringify(data, null, 2) + "\n");
        return text(`${p.item}/${p.scenario} passes=${sc.passes}; item passes=${item.passes}`);
      },
    });
  }

  // ---- Orchestrator tools ----
  pi.registerTool({
    name: "harness_state",
    label: "Harness state",
    description:
      "Read/modify .ai/<slug>/state.json safely (atomic, schema-validated). Actions: init, open, repair, verify_fix, extend_ownership, lesson_resolve, get, status (read-only situation snapshot: running/pending/blocked + recommended next action; never launches anything), set_phase (content-gated; 'done' is refused), pr_draft (text=summary, name=title, symptom=caveats one per line; writes pr.md), finalize (phase pr -> secret scan, commit .ai/<slug>, done; does not push: use relay_pr after it), step, counter, approval (only 'pending'), slice, checks, question, answer, artifact, lesson_add, lessons_for, unlock, docreview_lenses (name=spec|design: lanes for relay-doc-reviewer), docreview_consolidate (name=doc; counts a round, cap docReview.maxRounds), docreview_resolve (name=doc, text=JSON [{id,action:fix|contest|escalate|decline,justification,evidence?}]), docreview_close (name=doc, status=accept|skip, text=reason).",
    promptSnippet: "Change Relay run state (never edit state.json by hand)",
    parameters: Type.Object({
      action: StringEnum(["init", "open", "get", "status", "set_phase", "pr_draft", "pr_record", "budget_forecast", "budget_extend", "finalize", "step", "counter", "approval", "slice", "checks", "question", "answer", "artifact", "lesson_add", "lessons_for", "unlock", "merge_research", "review_lenses", "consolidate_review", "waive_review", "verify_fix", "extend_ownership", "lesson_resolve", "repair", "docreview_lenses", "docreview_consolidate", "docreview_resolve", "docreview_close"] as const),
      slug: Type.Optional(Type.String()),
      requirement: Type.Optional(Type.String()),
      phase: Type.Optional(Type.String()),
      count: Type.Optional(Type.Number({ description: "budget_extend: extra subagent calls" })),
      name: Type.Optional(Type.String({ description: "step id, counter name, approval name, slice id, artifact name" })),
      status: Type.Optional(Type.String()),
      agent: Type.Optional(Type.String()),
      cap: Type.Optional(Type.Number()),
      path: Type.Optional(Type.String({ description: "artifact path relative to repo root" })),
      commit: Type.Optional(Type.String()),
      commands: Type.Optional(Type.Record(Type.String(), Type.String())),
      text: Type.Optional(Type.String({ description: "question text / answered question" })),
      role: Type.Optional(Type.String()),
      symptom: Type.Optional(Type.String()),
      rule: Type.Optional(Type.String()),
      signature: Type.Optional(Type.String({ description: "failure signature; lesson_add requires counter failure:<signature> >= 2" })),
      takeover: Type.Optional(Type.Boolean()),
      worktree: Type.Optional(Type.Boolean({ description: "init/open: default true = run the feature in its own git worktree (branch relay/<slug>); false = in place" })),
      base: Type.Optional(Type.String({ description: "init: base ref for the new worktree branch (default HEAD)" })),
    bases: Type.Optional(Type.Record(Type.String(), Type.String(), { description: "init (workspace): per-repo base ref, e.g. {\"api\":\"origin/feature-x\"}; each repo branches from its own base and baseSha is recorded" })),
      dir: Type.Optional(Type.String({ description: "workspace mode: run an in-place (worktree=false) feature inside this child repo directory (used by /relay-init per-repo scouts)" })),
    }),
    async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
      const repoCwd = p.dir ? path.resolve(ctx.cwd || process.cwd(), p.dir) : ctx.cwd || process.cwd();
      let cwd = rootOf(ctx);
      const lock = () => path.join(cwd, featureDir(), ".lock");
      try {
        if (p.action === "init") {
          if (!p.slug || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.slug)) return text("error: slug must be kebab-case");
          if (!p.requirement) return text("error: requirement required");
          let wt: any;
          let wsInit: any;
          const wsd = (WS.detectWorkspace as any)(repoCwd, configOf(repoCwd));
          if (wsd.mode === "workspace" && p.worktree !== false) {
            try {
              const c = WS.ensureContainer(wsd.root, p.slug, wsd.repos.map((r: any) => r.name));
              wt = { path: c.path, branch: c.branch, base: "HEAD", created: c.created };
              wsInit = { root: wsd.root, repos: {} };
              for (const [rn, ref] of Object.entries<string>(p.bases || {})) {
                const r = wsd.repos.find((x: any) => x.name === rn);
                if (!r) return text(`error: bases names unknown repo "${rn}" (repos: ${wsd.repos.map((x: any) => x.name).join(", ")})`);
                try { git(r.path, "rev-parse", "--verify", `${ref}^{commit}`); } catch { return text(`error: base "${ref}" does not exist in repo ${rn}`); }
                wsInit.repos[rn] = { path: r.path, branch: wt.branch, base: ref };
              }
              const empty = wsd.repos.filter((r: any) => !r.hasCommit).map((r: any) => r.name);
              if (empty.length) return text(`error: repo(s) without a commit: ${empty.join(", ")}. Make an initial commit or exclude them via relay.config.json workspace.exclude.`);
            } catch (e: any) { return text(`error: cannot create workspace feature container: ${e.message}`); }
          } else if (wsd.mode === "none" && p.worktree !== false) {
            return text("error: this directory is neither a git repo nor a workspace containing git repos (child dirs with .git).");
          } else if (p.worktree !== false) {
            try { wt = ensureWorktree(repoCwd, p.slug, { base: p.base }); }
            catch (e: any) { return text(`error: cannot create worktree (use worktree=false to run in place): ${e.message}`); }
            excludeHarnessFiles(wt.path);
          }
          cwd = wt ? wt.path : repoCwd;
          const prevSlug = slug, prevRoot = root;
          slug = p.slug;
          if (fs.existsSync(stateFile(cwd))) { slug = prevSlug; return text(`error: feature already exists${wt ? ` in ${cwd}` : ""}; use open`); }
          root = cwd;
          fs.mkdirSync(path.join(cwd, featureDir(), "evidence"), { recursive: true });
          fs.mkdirSync(path.join(cwd, featureDir(), "reports"), { recursive: true });
          const lk = S.acquireLock(lock());
          if (!lk.ok) { slug = prevSlug; root = prevRoot; return text("error: lock held"); }
          const worktree = wt ? { path: wt.path, branch: wt.branch, base: wt.base, ...(wt.baseSha ? { baseSha: wt.baseSha } : {}) } : undefined;
          const ns: any = S.newState({ slug, requirement: p.requirement, worktree });
          if (wsInit) ns.workspace = wsInit;
          S.saveState(stateFile(cwd), ns, schema("state"));
          const lessons = path.join(cwd, ".ai", "lessons.md");
          if (!fs.existsSync(lessons)) fs.copyFileSync(path.join(RELAY_HOME, "templates", "lessons.md"), lessons);
          if (wsInit) return text(`initialised workspace feature ${featureDir()} in container ${wt.path} (branch ${wt.branch}, ${wt.created ? "created" : "re-attached"}). Workspace root ${wsInit.root}; repos: ${wsd.repos.map((r: any) => r.name).join(", ")}. Repo worktrees are created lazily for the repos the plan touches, as <container>/<repo>. Use absolute paths under the container for every feature file; reference repos by name (<repo>/path). Main checkouts at ${wsInit.root}\<repo> are read-only reference.`);
          return text(wt
            ? `initialised ${featureDir()} in worktree ${wt.path} (branch ${wt.branch}, ${wt.created ? "created" : "re-attached"}). ALL work happens there: use absolute paths under ${wt.path} for every write/read of feature files.`
            : `initialised ${featureDir()} in place (no worktree) at ${cwd}`);
        }
        if (p.action === "open") {
          if (pausedNow) return text("error: Relay is paused (/relay-pause). Do not re-open or re-launch workers; wait for the user to run /relay-resume.");
          const prevSlug = slug, prevRoot = root;
          slug = p.slug;
          if (!slug) { slug = prevSlug; return text("error: slug required"); }
          const found = p.worktree === false ? undefined : (() => {
            try {
              const wc = WS.containerPath(path.resolve(repoCwd), slug);
              if (!(WS.isGitRepo as any)(repoCwd) && fs.existsSync(path.join(wc, ".git"))) return { path: wc, branch: branchFor(slug) };
              return findWorktree(repoCwd, slug);
            } catch { return undefined; }
          })();
          cwd = found ? found.path : repoCwd;
          if (!fs.existsSync(stateFile(cwd))) { slug = prevSlug; return text(`error: no .ai/${p.slug}/state.json in ${cwd}${found ? "" : ` (no worktree on branch ${branchFor(p.slug)} found)`}`); }
          root = cwd;
          const lk = S.acquireLock(lock(), { takeover: !!p.takeover });
          if (!lk.ok) { slug = prevSlug; root = prevRoot; return text(`lock held by pid ${lk.pid} since ${lk.timestamp} (stale=${lk.stale}). If stale, confirm with the user and retry with takeover=true.`); }
          if (found) excludeHarnessFiles(found.path);
          const { state, errors } = S.loadState(stateFile(cwd), schema("state"));
          if (!state) return text(`state.json corrupt/invalid: ${errors.join("; ")}. Re-run the producing step.`);
          const report: any = { phase: state.phase, worktree: state.worktree ? { ...state.worktree, path: cwd } : null, hashMismatches: S.verifyArtifacts(state, cwd), runningSteps: [], missingCommits: [], pendingQuestions: state.pendingQuestions, pendingApprovals: [] };
          report.resumedFrom = state.paused ? { ...state.paused } : (lk as any).dead ? { reason: "previous session died (stale lock taken over)" } : undefined;
          report.interrupted = S.markInterrupted(state, state.paused ? "paused" : "interrupted (session died)");
          report.repaired = (reconcile as any)(state, cwd, featureDir(), (c: string, repo?: string) => { try { git(repo ? path.join(cwd, repo) : cwd, "merge-base", "--is-ancestor", c, "HEAD"); return true; } catch { return false; } });
          report.interrupted = report.interrupted.filter((l: string) => { const [k, id] = l.split(":"); return (k === "slice" ? state.slices[id] : state.steps[id])?.status === "interrupted"; });
          if (!report.repaired.length) delete report.repaired;
          for (const [id, s] of Object.entries<any>(state.steps)) if (s.status === "interrupted") report.runningSteps.push(id);
          if (report.interrupted.length) {
            // a killed worker may have left partial writes in the feature worktree; park them so the re-run starts clean
            const wipLabel = `${slug}--${(report.interrupted.find((x: string) => x.startsWith("slice:")) || "slice:feature").slice(6)}`;
            try { if ((saveWip as any)(cwd, wipLabel)) report.stashedPartialWork = true; } catch { /* best effort */ }
            const wmk = readMarker(cwd);
            if (wmk?.repos) try { const sr = WS.saveWipRepos(cwd, wmk.repos, wipLabel); if (sr.length) { report.stashedPartialWork = true; report.stashedRepos = sr; } } catch { /* best effort */ }
          }
          delete state.paused;
          pausedNow = false;
          S.saveState(stateFile(cwd), state, schema("state"));
          if (report.interrupted.length) report.note = "interrupted steps/slices must be RE-RUN (their partial output was discarded; counters and finished work are kept)";
          for (const [id, s] of Object.entries<any>(state.slices)) {
            if (s.status !== "merged" || !s.commit) continue;
            try { git(s.repo ? path.join(cwd, s.repo) : cwd, "merge-base", "--is-ancestor", s.commit, "HEAD"); } catch { report.missingCommits.push(id); }
          }
          for (const [n, v] of Object.entries(state.approvals)) if (v === "pending") report.pendingApprovals.push(n);
          try { report.dirty = git(cwd, "status", "--porcelain").split("\n").filter(Boolean); } catch { report.dirty = ["(git unavailable)"]; }
          for (const rn of Object.keys(state.workspace?.repos || {})) { try { report.dirty.push(...git(path.join(cwd, rn), "status", "--porcelain").split("\n").filter(Boolean).map((l: string) => `${rn}: ${l}`)); } catch { /* repo worktree missing */ } }
          if (state.workspace) report.workspace = { root: state.workspace.root, repos: Object.keys(state.workspace.repos) };
          try { report.situation = situationFor(cwd)?.text; } catch { /* optional */ }
          return text(JSON.stringify(report, null, 2), report);
        }
        if (!slug) return text("error: no active feature; call init or open first");
        if (p.action === "repair") {
          const done: string[] = withState(cwd, (st: any) => (reconcile as any)(st, cwd, featureDir(), (c: string, repo?: string) => { try { git(repo ? path.join(cwd, repo) : cwd, "merge-base", "--is-ancestor", c, "HEAD"); return true; } catch { return false; } })) as string[];
          return text(done.length ? `repaired:\n- ${done.join("\n- ")}` : "nothing to repair (no interrupted step/slice has completed outputs)");
        }
        if (p.action === "get") return text(fs.readFileSync(stateFile(cwd), "utf8"));
        if (p.action === "status") { const s = situationFor(cwd); return text(s ? s.text : "error: state unreadable", s); }
        if (p.action === "merge_research") {
          const r = (mergeResearch as any)(cwd, featureDir(), p.text || "");
          return text(r.ok ? `research.md merged from topics: ${r.topics.join(", ")}` : `error: ${r.error}`);
        }
        if (p.action === "review_lenses") {
          let cfg: any = {};
          for (const b of cfgBases(cwd)) { const f = path.join(b, "relay.config.json"); if (fs.existsSync(f)) { try { cfg = readJson(f); } catch { /* ignore */ } break; } }
          const st0 = readJson(stateFile(cwd));
          const changed: string[] = st0.workspace
            ? Object.entries<any>(st0.workspace.repos).flatMap(([rn, ri]) => ((reviewChangedFiles as any)(path.join(cwd, rn), ri.baseSha || ri.base, defaultBranch(path.join(cwd, rn))) as string[]).map((f) => `${rn}/${f}`))
            : (reviewChangedFiles as any)(cwd, st0.worktree?.base, defaultBranch(cwd));
          return text(JSON.stringify({ lenses: (reviewLenses as any)(cfg, changed), maxRounds: capsOf(cfg).review }));
        }
        if (p.action === "waive_review") {
          // the only sanctioned way to accept a blocking finding: explicit human confirmation, recorded and shown in review.md
          if (!ctx.hasUI) return text("error: waive_review needs the human to confirm (no UI available)");
          const cit = String(p.text || ""), why = String(p.message || "");
          let okc = false;
          humanNotify(cwd, "escalation", "Waive review finding?", cit, slug);
          try { okc = await ctx.ui.confirm("Waive review finding?", `${cit}\n\nReason: ${why}\n\nThe finding stays in review.md marked WAIVED and is listed as a caveat.`); } catch (e: any) { return text(`error: waiver confirmation failed (${e?.message || e}); nothing was recorded, retry`); }
          if (!okc) return text("waiver declined by the user (nothing recorded)");
          const w: any = (addWaiver as any)(cwd, featureDir(), cit, why);
          return text(w.ok ? `waiver recorded for ${w.key} (reason: ${why}); now run consolidate_review (no lenses argument) to apply it` : `error: ${w.error}`);
        }
        if (p.action === "consolidate_review") {
          const want = p.text ? String(p.text).split(",").map((s) => s.trim()).filter(Boolean) : null;
          const caps = capsOf(configOf(cwd));
          const gate: any = withState(cwd, (st: any) => (reviewRerun as any)(st, want, caps.review));
          if (!gate.ok) return text(`error: ${gate.error}`);
          const r = (consolidateReview as any)(cwd, featureDir(), schema("review-lens"), want);
          if (!r.ok) { if (gate.round) withState(cwd, (st: any) => { st.counters["review-rounds"].count -= 1; }); return text(`error: ${r.error}`); }
          const np: any = noProgress(cwd, featureDir(), "review", (openBlocking as any)(cwd, featureDir()).map((f: any) => f.citation), caps.noProgress);
          const rr = withState(cwd, (st: any) => st.counters["review-rounds"]) as any;
          return text(JSON.stringify({ ...r, consolidation: r.round, reReviewRounds: `${rr?.count ?? 0}/${rr?.cap ?? caps.review}`, ...(np.stalled ? { escalate: np.message } : {}) }));
        }
        if (p.action === "verify_fix") {
          // targeted re-check of earlier blocking findings: free (not counted against the review cap)
          if (!p.text) return text(JSON.stringify({ openBlocking: (openBlocking as any)(cwd, featureDir()), next: "delegate a relay-reviewer to verify ONLY these findings against the fix commits; then call verify_fix with text=JSON [{citation, commit}] for each confirmed fix, then consolidate_review (no lenses)" }));
          let items: any; try { items = JSON.parse(p.text); } catch { return text("error: text must be JSON [{citation, commit}]"); }
          const r: any = (resolveFindings as any)(cwd, featureDir(), Array.isArray(items) ? items : []);
          if (!r.ok) return text(`error: ${r.error}`);
          const c = (consolidateReview as any)(cwd, featureDir(), schema("review-lens"), null, { free: true });
          return text(c.ok ? JSON.stringify({ resolved: r.resolved, ...c }) : `resolved recorded; consolidate failed: ${c.error}`);
        }
        if (p.action === "extend_ownership") {
          let a: any; try { a = JSON.parse(p.text || ""); } catch { return text("error: text must be JSON {slice, globs:[...], reason}"); }
          const r: any = (addExtension as any)(cwd, featureDir(), a.slice, a.globs, a.reason);
          return text(r.ok ? `ownership of ${a.slice} extended: ${r.globs.join(", ")} (recorded in decisions.md)` : `error: ${r.error}`);
        }
        if (p.action === "lesson_resolve") {
          const r: any = (resolveLesson as any)(cwd, p.name || p.text, p.commit);
          return text(r.ok ? `lesson ${r.id} retired` : `error: ${r.error}`);
        }
        if (p.action.startsWith("docreview_")) {
          const doc = String(p.name || "");
          if (!DR.DOCS.includes(doc)) return text("error: name must be spec or design");
          const dcfg = DR.docReviewConfig(configOf(cwd), doc);
          if (p.action === "docreview_lenses") return text(JSON.stringify({ doc, enabled: dcfg.enabled, lanes: dcfg.lenses.map((l: string) => `${doc}-${l}`), maxRounds: dcfg.maxRounds, documents: DR.docFiles(doc).map((n: string) => `${featureDir()}/${n}`) }));
          if (p.action === "docreview_consolidate") {
            const gate: any = withState(cwd, (st: any) => DR.docReviewRound(st, doc, dcfg.maxRounds));
            if (!gate.ok) return text(`error: ${gate.error}`);
            const r: any = DR.consolidateDocReview(cwd, featureDir(), doc, schema("docreview-lens"), { lenses: dcfg.lenses, round: gate.round, config: dcfg });
            if (!r.ok) withState(cwd, (st: any) => { st.counters[`docreview-${doc}`].count -= 1; });
            let np: any = { stalled: false };
            if (r.ok) { try { const cj = readJson(path.join(cwd, featureDir(), "reports", `docreview-${doc}-consolidated.json`)); np = noProgress(cwd, featureDir(), `docreview-${doc}`, (cj.findings || []).filter((f: any) => (f.severity === "blocker" || f.severity === "major") && !f.settled).map((f: any) => f.key), capsOf(configOf(cwd)).noProgress); } catch { /* best effort */ } }
            return text(r.ok ? JSON.stringify({ ...r, ...(np.stalled ? { escalate: np.message } : {}) }) : `error: ${r.error}`);
          }
          if (p.action === "docreview_resolve") {
            let ds: any; try { ds = JSON.parse(p.text || ""); } catch (e: any) { return text(`error: text must be a JSON array of decisions: ${e.message}`); }
            const r: any = DR.resolveDocReview(cwd, featureDir(), doc, ds);
            return text(r.ok ? JSON.stringify(r) : `error: ${r.error}`);
          }
          if (p.status === "skip" && DR.docReviewConfig(configOf(cwd), doc).enabled && configOf(cwd).docReview?.allowSkip !== true) return text(`error: skipping the ${doc} document review is not allowed on size alone. Run docreview_lenses/docreview_consolidate (one round is enough for a small change), or set relay.config.json docReview.allowSkip=true / docReview.enabled=false if the human decided to skip.`);
          const r: any = DR.closeDocReview(cwd, featureDir(), doc, p.status || "", p.text || "");
          return text(r.ok ? `${doc} review ${r.status}` : `error: ${r.error}`);
        }
        if (p.action === "unlock") { S.releaseLock(lock()); return text("lock released"); }
        if (p.action === "lessons_for") {
          const f = path.join(cwd, ".ai", "lessons.md");
          const l = fs.existsSync(f) ? lessonsFor(fs.readFileSync(f, "utf8"), p.role) : [];
          return text(JSON.stringify(l, null, 2));
        }
        if (p.action === "lesson_add") {
          const st = readJson(stateFile(cwd));
          const c = st.counters[`failure:${p.signature}`];
          if (!p.signature || !c || c.count < 2) return text("refused: lessons need the same failure twice (counter failure:<signature> >= 2)");
          const f = path.join(cwd, ".ai", "lessons.md");
          const cur = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : fs.readFileSync(path.join(RELAY_HOME, "templates", "lessons.md"), "utf8");
          S.writeFileAtomic(f, addLesson(cur, { date: new Date().toISOString().slice(0, 10), role: p.role, symptom: p.symptom, rule: p.rule }));
          return text("lesson recorded");
        }
        const out = withState(cwd, (st: any) => {
          switch (p.action) {
            case "set_phase":
              if (!S.PHASES.includes(p.phase)) throw new Error(`unknown phase ${p.phase}`);
              if (p.phase === "done") throw new Error("use harness_state action=finalize (after pr_draft) to finish the run");
              {
                const miss = phaseRequires(p.phase, featureDir()).filter((f: string) => !fs.existsSync(path.join(cwd, f)));
                if (miss.length) throw new Error(`cannot enter ${p.phase}: missing ${miss.join(", ")}. Re-run the producing worker.`);
                try { (recordLessons as any)(cwd, readJson(path.join(cwd, featureDir(), "holdout", "results.json"))); } catch { /* no results yet */ }
                const probs = (phaseProblems as any)({ lessons: (loadLessons as any)(cwd), phase: p.phase, cwd, featureDir: featureDir(), state: st, schemas: gateSchemas(), threshold: satThreshold(cwd), requiredApprovals: (requiredApprovals as any)(configOf(cwd)), requiredChecks: checkGate(cwd, st).required, head: checkGate(cwd, st).head, docReview: DR.docReviewConfig(configOf(cwd), "spec").enabled, testability: configOf(cwd).testability !== false });
                probs.push(...checkGate(cwd, st).extra);
                if (probs.length) throw new Error(`cannot enter ${p.phase}:\n- ${probs.join("\n- ")}`);
              }
              st.phase = p.phase;
              if (p.phase === "implement") { try { const sl = readJson(path.join(cwd, featureDir(), "plan.json")).slices.length; const need = forecastCalls({ slices: sl, repos: Math.max(1, Object.keys(st.workspace?.repos || {}).length) }); const cap = withExtra(budgetOf(cwd), extraCalls(path.join(cwd, featureDir()))).maxSubagentCalls; return `phase=implement; budget forecast ~${need} calls${cap != null ? ` vs cap ${cap}${need > cap ? " - FORECAST EXCEEDS CAP, extend with budget_extend" : ""}` : ""}`; } catch { /* no plan */ } }
              return `phase=${p.phase}`;
            case "budget_forecast": {
              let sl = 1; try { sl = readJson(path.join(cwd, featureDir(), "plan.json")).slices.length; } catch { /* no plan yet */ }
              const repos = Math.max(1, Object.keys(st.workspace?.repos || {}).length);
              const need = forecastCalls({ slices: sl, repos }); const eff = withExtra(budgetOf(cwd), extraCalls(path.join(cwd, featureDir())));
              const used = st.usage?.subagentCalls || 0; const cap = eff.maxSubagentCalls;
              return `forecast ~${need} subagent calls total (${sl} slice(s), ${repos} repo(s)); used ${used}; cap ${cap ?? "none"}${cap != null && need > cap ? ` - FORECAST EXCEEDS CAP: extend with harness_state action=budget_extend count=${need - cap}` : ""}`;
            }
            case "budget_extend": {
              const n = Number(p.count); if (!(n > 0)) throw new Error("count (>0) required");
              return `budget extended by ${n}; total extension ${extendBudget(path.join(cwd, featureDir()), n)} (record the reason in decisions.md)`;
            }
            case "pr_record": {
              // provider-neutral: the agent opened the PR by whatever means it discovered; the harness only records it
              if (!p.text || !/^https?:\/\//.test(p.text)) throw new Error("text must be the PR URL (http/https); if no PR could be opened, leave pr.md and report instead");
              const key = p.name || "_";
              st.prs = { ...(st.prs || {}), [key]: { url: p.text, branch: st.worktree?.branch, at: new Date().toISOString() } };
              return `recorded PR for ${key}: ${p.text}`;
            }
            case "pr_draft": {
              if (!p.text) throw new Error("text (PR summary) required; caveats go in 'caveats'");
              const fe = readJson(path.join(cwd, featureDir(), "features.json"));
              const probs = (phaseProblems as any)({ phase: "pr", cwd, featureDir: featureDir(), state: st, schemas: gateSchemas(), threshold: satThreshold(cwd), requiredApprovals: (requiredApprovals as any)(configOf(cwd)), requiredChecks: checkGate(cwd, st).required, head: null });
              if (probs.length) throw new Error(`cannot draft PR:\n- ${probs.join("\n- ")}`);
              let evWarn: string[] = [];
              try {
                const fe2 = readJson(path.join(cwd, featureDir(), "features.json"));
                const ct = Number(git(cwd, "log", "-1", "--format=%ct", "--", ".", `:(exclude)${featureDir()}`)) * 1000 || 0;
                evWarn = (evidenceWarnings as any)(cwd, featureDir(), fe2, ct);
              } catch { /* best effort audit */ }
              if (evWarn.length) p.symptom = `${p.symptom || ""}\nEvidence audit: ${evWarn.join("; ")}`.trim();
              const unc = (uncitedClaims as any)(`${p.text || ""}\n${p.symptom || ""}`);
              if (unc.length) throw new Error(`cannot draft PR: these lines state measured results without citing an evidence file (add the backticked path, e.g. \`${featureDir()}/evidence/<file>\`, or drop the number):\n- ${unc.join("\n- ")}`);
              const ev = path.join(cwd, featureDir(), "evidence");
              const checkLogs = fs.existsSync(ev) ? fs.readdirSync(ev).filter((n) => /^checks-.*\.log$/.test(n)).sort() : [];
              const checks = checkLogs.map((n) => {
                const t = fs.readFileSync(path.join(ev, n), "utf8");
                return `\`${featureDir()}/evidence/${n}\`: ${/^# RESULT: (PASS|FAIL)/m.exec(t)?.[1] ?? "?"}`;
              });
              const base = st.worktree?.base && st.worktree.base !== "HEAD" ? st.worktree.base : defaultBranch(cwd);
              const branch = st.worktree?.branch || git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
              let commits: string[] = [], diffStat = "";
              const wsSums = st.workspace ? WS.repoSummaries(cwd, st.workspace) : null;
              if (wsSums) { commits = wsSums.flatMap((s: any) => s.commits.map((c: string) => `[${s.name}] ${c}`)); diffStat = wsSums.map((s: any) => `# ${s.name}\n${s.diffStat}`).join("\n"); }
              else try { commits = git(cwd, "log", "--oneline", `${base}..HEAD`).split("\n").filter(Boolean); diffStat = git(cwd, "diff", "--stat", `${base}...HEAD`); } catch { /* base unknown */ }
              const rv = fs.readFileSync(path.join(cwd, featureDir(), "reports", "review.md"), "utf8");
              const reports = fs.readdirSync(path.join(cwd, featureDir(), "reports")).filter((n) => /^verify-.*\.json$/.test(n)).map((n) => `${featureDir()}/reports/${n}`);
              let sat: any = null;
              try { sat = (holdoutResultProblems as any)(cwd, featureDir(), gateSchemas(), 0).sat; } catch { /* no holdouts */ }
              const md = (renderPr as any)({ satisfaction: sat, slug, title: p.name || slug, summary: p.text, caveats: p.symptom ? String(p.symptom).split("\n").filter(Boolean) : [], features: fe, featureDir: featureDir(), branch, base, checks, commits, diffStat, reviewExcerpt: rv.slice(0, 1500), verifyReports: reports, baselineNote: RG.baselineNote(RG.loadBaselineChecks(path.join(cwd, featureDir()))) });
              if (wsSums) {
                const md2 = md.replace(/## Create the PR[\s\S]*$/, WS.multiRepoCreateSection(wsSums, featureDir()) + "\n");
                S.writeFileAtomic(path.join(cwd, featureDir(), "pr.md"), md2);
                for (const s of wsSums) S.writeFileAtomic(path.join(cwd, featureDir(), `pr-${s.name}.md`), WS.renderRepoPr({ slug: slug!, title: p.name || slug!, summary: p.text, repo: s.name, summaries: wsSums, root: st.workspace.root }));
                return `pr.md + ${wsSums.map((s: any) => `pr-${s.name}.md`).join(", ")} written. Next: harness_state action=finalize`;
              }
              S.writeFileAtomic(path.join(cwd, featureDir(), "pr.md"), md);
              return `pr.md written (${md.length} chars). Next: harness_state action=finalize`;
            }
            case "finalize": {
              if (st.phase !== "pr") throw new Error(`finalize requires phase=pr (now ${st.phase})`);
              const probs = (phaseProblems as any)({ phase: "done", cwd, featureDir: featureDir(), state: st, schemas: gateSchemas(), threshold: satThreshold(cwd), requiredApprovals: (requiredApprovals as any)(configOf(cwd)), requiredChecks: checkGate(cwd, st).required, head: null });
              if (probs.length) throw new Error(`cannot finalize:\n- ${probs.join("\n- ")}`);
              st.phase = "done";
              return "__finalize__";
            }
            case "step":
              if (p.status === "running") S.beginStep(st, p.name, { agent: p.agent });
              else S.finishStep(st, p.name, { status: p.status });
              return `step ${p.name} ${p.status}`;
            case "counter": {
              const caps = capsOf(configOf(cwd));
              const r = S.bump(st, p.name, p.cap ?? capFor(p.name, caps));
              if (r.exceeded) humanNotify(cwd, "cap", `${p.name} cap reached`, `${p.name}: ${r.count}/${r.cap}; needs your decision`, slug);
              let np = "";
              if (p.text) { const n: any = noProgress(cwd, featureDir(), p.name, String(p.text).split(/[\n;]/).map((s) => s.trim()).filter(Boolean), caps.noProgress); if (n.stalled) np = ` ${n.message}`; }
              return `${p.name}: ${r.count}/${r.cap}${r.exceeded ? " CAP EXCEEDED: escalate to the user" : ""}${np}`;
            }
            case "approval":
              if (p.status !== "pending") throw new Error("only relay_approval can approve/reject; this action sets 'pending'");
              st.approvals[p.name] = "pending"; return `approval ${p.name} pending`;
            case "slice":
              st.slices[p.name] = { status: p.status, ...(p.commit ? { commit: p.commit } : {}) };
              return `slice ${p.name} ${p.status}`;
            case "checks": st.checks = { ...st.checks, ...p.commands }; return "checks saved";
            case "question":
              st.pendingQuestions.push(p.text); humanNotify(cwd, "question", "Question for you", String(p.text), slug); return "question queued";
            case "answer":
              st.pendingQuestions = st.pendingQuestions.filter((q: string) => !matchQuestion(q, p.text)); return "question cleared";
            case "artifact": {
              const abs = path.join(cwd, p.path);
              st.artifacts[p.name] = { path: posix(p.path), sha256: S.sha256File(abs) };
              return `artifact ${p.name} recorded`;
            }
          }
          throw new Error(`unknown action ${p.action}`);
        });
        if (out === "__finalize__") {
          const c = (commitArtefacts as any)(cwd, featureDir(), `relay: ${slug} artefacts (spec, design, plan, evidence, pr.md)`);
          if (!c.ok) {
            withState(cwd, (st: any) => { st.phase = "pr"; });
            humanNotify(cwd, "failed", "Finalize refused", String(c.error), slug); return text(`finalize refused: ${c.error}`);
          }
          S.releaseLock(lock());
          humanNotify(cwd, "finished", "Run finished", "Feature is done; review pr.md and use relay_pr to open PRs", slug);
          const fst = readJson(stateFile(cwd));
          if (fst.workspace) {
            const sums = WS.repoSummaries(cwd, fst.workspace);
            const dirty = sums.filter((s: any) => s.dirty.length).map((s: any) => `${s.name} (${s.dirty.length} uncommitted)`);
            return text(`done. Workspace feature: artefacts committed in the container (${String(c.commit).slice(0, 8)}); repo branches: ${sums.map((s: any) => `${s.name}=${s.branch} (${s.commits.length} commits)`).join(", ")}. Nothing pushed yet. PR texts: ${featureDir()}/pr.md and pr-<repo>.md. Next: relay_pr plan, then relay_pr open (asks the user; disabled by pr.auto=false).${dirty.length ? ` WARNING uncommitted changes in: ${dirty.join(", ")}.` : ""}`);
          }
          return text(`done. Artefacts committed (${String(c.commit).slice(0, 8)}) on branch ${readJson(stateFile(cwd)).worktree?.branch ?? "(in place)"}. Nothing pushed yet. PR text: ${featureDir()}/pr.md. Next: relay_pr plan, then relay_pr open (asks the user; disabled by pr.auto=false).`);
        }
        return text(String(out));
      } catch (e: any) {
        return text(`error: ${e.message}`);
      }
    },
  });

  const initTool = () => pi.registerTool({
    name: "relay_init",
    label: "Repo init",
    description: "Prepare a repo for Relay (/relay-init). Actions: workspace_plan (workspace root: per-repo init status), preflight, bootstrap_git, detect, preview, apply (items: agents-md|gitignore|config), install_verifier, baseline, commit, report. Anything that writes user files or installs software asks the user to confirm first, regardless of autonomy.",
    parameters: Type.Object({
      action: StringEnum(["preflight", "bootstrap_git", "detect", "preview", "apply", "install_verifier", "baseline", "commit", "report", "workspace_plan"] as const),
      items: Type.Optional(Type.Array(Type.String())),
      refresh: Type.Optional(Type.Boolean()),
      repo: Type.Optional(Type.String({ description: "workspace (multi-repo) mode: run the action inside this child repo; omit to act on the workspace root (repo map, workspace AGENTS.md/config, verifier tools)" })),
    }),
    async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
      const base0 = ctx.cwd ?? process.cwd();
      const wsd0: any = (WS.detectWorkspace as any)(base0, configOf(base0));
      const wsMode = wsd0.mode === "workspace" && !p.repo;
      if (p.repo && wsd0.mode === "workspace" && !wsd0.repos.some((r: any) => r.name === p.repo)) return text(`error: unknown repo ${p.repo} (workspace repos: ${wsd0.repos.map((r: any) => r.name).join(", ")})`);
      const cwd = p.repo && wsd0.mode === "workspace" ? path.join(base0, p.repo) : base0;
      const dir = path.join(cwd, ".ai", I.INIT_SLUG);
      const rel = (f: string) => posix(path.relative(cwd, f));
      const ask = async (title: string, msg: string): Promise<boolean> => ctx.hasUI ? !!(await ctx.ui.confirm(title, msg)) : false;
      const stateP = path.join(dir, "init.json");
      const st: any = fs.existsSync(stateP) ? readJson(stateP) : { applied: [], skipped: [], written: [] };
      const save = () => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(stateP, JSON.stringify(st, null, 2)); };
      // init.detect=false (relay.config.json) disables built-in candidate-command detection; the scout agent then discovers every command itself
      const detectFor = (dir: string) => (I as any).applyInitConfig(I.detect(dir), dir, configOf(base0).init || {});
      const detection = () => {
        if (!wsMode) return detectFor(cwd);
        // workspace root: repos with a UI decide verifier tooling; checks are per repo (use repo=<name>)
        const per = wsd0.repos.map((r: any) => ({ name: r.name, d: detectFor(r.path) }));
        return { ...(per.find((x: any) => x.d.ui?.length || x.d.ui === true)?.d || per[0].d), perRepo: Object.fromEntries(per.map((x: any) => [x.name, { stacks: x.d.stacks, apps: x.d.apps, checks: x.d.checks, ui: x.d.ui }])) };
      };
      const wsDets = () => Object.fromEntries(wsd0.repos.map((r: any) => [r.name, detectFor(r.path)]));
      const wsDraft = () => { const dets = wsDets(); const rels = (WI.relations as any)(wsd0.repos, dets); const repoAgents = Object.fromEntries(wsd0.repos.map((r: any) => [r.name, (WI.repoInitStatus as any)(r).agentsMd])); return { dets, draft: (WI.renderWorkspaceAgents as any)(wsd0.repos, dets, rels, { repoAgents }) as string }; };
      const readIf = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
      try {
        switch (p.action) {
          case "workspace_plan": {
            if (!wsMode) return text("not at a workspace root; use repo=<name> or run in the parent folder");
            let cfg: any = {}; try { cfg = readJson(path.join(cwd, "relay.config.json")); } catch { /* none */ }
            const scanned = (WS.listRepos as any)(cwd, {}).map((r: any) => r.name);
            const listed = wsd0.repos.map((r: any) => r.name);
            const excluded = (cfg.workspace?.exclude || []).map(String);
            const unlisted = scanned.filter((n: string) => !listed.includes(n) && !excluded.includes(n));
            return text(JSON.stringify({ mode: "workspace", root: cwd, repos: wsd0.repos.map((r: any) => (WI.repoInitStatus as any)(r)), unlistedRepos: unlisted, note: unlisted.length ? "these child repos are not in relay.config.json workspace.repos; Relay will not touch them unless you add them" : undefined, next: "harness_state init worktree=false dir=<first repo> slug=repo-init once; relay_init repo=<name> action=detect for each repo; ONE parallel relay_subagent call with a relay-repo-scout task per repo (task.repo=<name>); then per repo relay_init repo=<name> preview/apply/install_verifier/baseline/commit; finally at the root: apply items=[config, agents-md], then report" }, null, 2));
          }
          case "preflight":
            if (wsMode) return text(JSON.stringify({ mode: "workspace", root: cwd, note: "parent is not a git repo (expected). Init each repo with repo=<name>; Relay will not git-init or commit the workspace root.", repos: wsd0.repos }, null, 2));
            return text(JSON.stringify(I.preflight(cwd), null, 2));
          case "bootstrap_git": {
            if (wsMode) return text("refused: the workspace root is deliberately not a git repo. Use repo=<name> for child repos.");
            const pf = I.preflight(cwd);
            if (pf.isRepo && pf.commits > 0) return text("already a git repo with commits; nothing to do");
            if (!(await ask("Initialise git?", `${pf.isRepo ? "This repo has no commits." : "This folder is not a git repo."} Relay needs a repo with at least one commit. Run 'git init -b main' and make an initial commit of the current files?`))) return text("declined; /relay-init cannot continue without a git repo with a commit");
            const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=Relay", "-c", "user.email=relay@localhost", ...a], { cwd, encoding: "utf8" }).trim();
            if (!pf.isRepo) g("init", "-q", "-b", "main");
            const gi = path.join(cwd, ".gitignore");
            if (!fs.existsSync(gi)) fs.writeFileSync(gi, "node_modules/\n.env\n.env.*\n");
            g("add", "-A"); g("commit", "-q", "-m", "chore: initial commit (relay init)");
            return text(`git ready: ${g("rev-parse", "--short", "HEAD")}`);
          }
          case "detect": {
            const d = detection();
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, "detection.json"), JSON.stringify(d, null, 2));
            return text(`detection written to ${rel(path.join(dir, "detection.json"))}\n${JSON.stringify({ stacks: d.stacks, apps: d.apps, checks: d.checks, ui: d.ui, ci: d.ci, runtime: d.runtime }, null, 2)}`);
          }
          case "preview": {
            const d = detection();
            const draft = readIf(path.join(dir, "agents-draft.md"));
            const ex = readIf(path.join(cwd, "AGENTS.md"));
            const wsd = wsMode ? wsDraft() : null;
            const m = wsd ? I.mergeAgentsMd(ex, wsd.draft) : draft ? I.mergeAgentsMd(ex, draft) : null;
            const gi = I.mergeGitignore(readIf(path.join(cwd, ".gitignore")));
            let cfg: any = {}; try { cfg = readJson(path.join(cwd, "relay.config.json")); } catch { /* none */ }
            const mc = wsd ? (WI.mergeWorkspaceConfig as any)(cfg, wsd0.repos, wsd.dets) : I.mergeConfig(cfg, d, st.verifier);
            return text([
              m ? `AGENTS.md (${m.mode}${m.changed ? "" : ", unchanged"}):\n${ex ? I.unifiedDiff(ex, m.content) || "(no change)" : m.content}` : "AGENTS.md: no draft yet (run the repo scout)",
              wsMode ? ".gitignore: not touched at the workspace root (per repo)" : `.gitignore: add ${gi.added.join(", ") || "nothing"}`,
              `relay.config.json: add keys ${mc.added.join(", ") || "nothing"}`,
              `verifier plan: ${JSON.stringify(I.verifierPlan(d))}`,
            ].join("\n\n"));
          }
          case "apply": {
            const d = detection();
            const want: string[] = (p.items?.length ? p.items : ["agents-md", "gitignore", "config"]).filter((i: string) => !(wsMode && i === "gitignore"));
            const out: string[] = [];
            for (const item of want) {
              if (item === "agents-md") {
                const draft = wsMode ? wsDraft().draft : readIf(path.join(dir, "agents-draft.md"));
                if (!draft) { out.push("agents-md: no draft; run the repo scout first"); continue; }
                const ex = readIf(path.join(cwd, "AGENTS.md"));
                const m = I.mergeAgentsMd(ex, draft);
                if (!m.changed) { out.push("agents-md: already up to date"); continue; }
                const shown = ex ? I.unifiedDiff(ex, m.content) : m.content;
                if (!(await ask(`Write AGENTS.md (${m.mode})?`, shown.slice(0, 6000)))) { st.skipped.push("AGENTS.md (declined)"); out.push("agents-md: declined"); continue; }
                S.writeFileAtomic(path.join(cwd, "AGENTS.md"), m.content);
                st.written.push("AGENTS.md"); st.applied.push(`AGENTS.md ${m.mode}`); out.push(`agents-md: written (${m.mode})`);
              } else if (item === "gitignore") {
                const f = path.join(cwd, ".gitignore");
                const g = I.mergeGitignore(readIf(f));
                if (!g.added.length) { out.push("gitignore: already complete"); continue; }
                if (!(await ask("Update .gitignore?", `Add:\n${g.added.join("\n")}`))) { st.skipped.push(".gitignore (declined)"); out.push("gitignore: declined"); continue; }
                S.writeFileAtomic(f, g.content);
                st.written.push(".gitignore"); st.applied.push(`.gitignore +${g.added.length}`); out.push(`gitignore: added ${g.added.join(", ")}`);
              } else if (item === "config") {
                const f = path.join(cwd, "relay.config.json");
                let cur: any = null; try { cur = readJson(f); } catch { /* none */ }
                const c = wsMode ? (WI.mergeWorkspaceConfig as any)(cur, wsd0.repos, wsDets()) : I.mergeConfig(cur, d, st.verifier);
                if (!c.added.length) { out.push("config: nothing to add"); continue; }
                const shown = JSON.stringify(Object.fromEntries(c.added.map((k: string) => [k, c.config[k]])), null, 2);
                if (!(await ask(`${cur ? "Update" : "Create"} relay.config.json?`, shown))) { st.skipped.push("relay.config.json (declined)"); out.push("config: declined"); continue; }
                S.writeFileAtomic(f, JSON.stringify(c.config, null, 2) + "\n");
                st.written.push("relay.config.json"); st.applied.push(`relay.config.json +${c.added.join(",")}`); out.push(`config: added ${c.added.join(", ")}`);
              }
            }
            save();
            return text(out.join("\n"));
          }
          case "install_verifier": {
            const plan = I.verifierPlan(detection());
            const item = plan.items[0];
            if (!item) return text(`nothing to install.\n${plan.notes.join("\n")}`);
            const tools = path.join(cwd, I.TOOLS_DIR);
            if (!p.refresh && fs.existsSync(path.join(tools, "node_modules", "playwright")) && fs.existsSync(path.join(tools, "shot.mjs"))) { st.verifier = { tools: I.TOOLS_DIR, shot: `${I.TOOLS_DIR}/shot.mjs`, kind: "playwright" }; save(); return text("verifier tooling already installed (use refresh to reinstall)"); }
            if (!(await ask("Install browser verifier tooling?", `${item.summary}\n\nWill run in ${I.TOOLS_DIR}:\n${item.commands.join("\n")}\n\nDownloads Chromium (~150MB).\n${plan.notes.join("\n")}`))) { st.skipped.push("verifier tooling (declined)"); save(); return text("declined"); }
            fs.mkdirSync(tools, { recursive: true });
            if (!fs.existsSync(path.join(tools, "package.json"))) fs.writeFileSync(path.join(tools, "package.json"), JSON.stringify({ name: "relay-verifier-tools", private: true, type: "module" }, null, 2) + "\n");
            fs.writeFileSync(path.join(tools, "shot.mjs"), I.SHOT_SCRIPT);
            for (const c of item.commands) {
              let r = await I.runShell(c, { cwd: tools, timeoutMs: 10 * 60_000 });
              if (r.status !== 0 && /npm install/.test(c)) {
                // the registry's `latest` tag may be an unpublishable alpha: retry with the newest stable release
                const vs = await I.runShell("npm view playwright versions --json", { cwd: tools, timeoutMs: 60_000 });
                const stable = I.latestStable(vs.stdout || "");
                if (stable) r = await I.runShell(`${c}@${stable}`, { cwd: tools, timeoutMs: 10 * 60_000 });
              }
              if (r.status !== 0) { const err = maskText(`${r.stdout}\n${r.stderr}`).slice(-600); st.verifier = { status: "failed", detail: `${c}: ${err.replace(/\s+/g, " ").trim().slice(-300)}` }; save(); return text(`FAILED: ${c}\n${err}`); }
            }
            const shotsDir = path.join(dir, "evidence"); fs.mkdirSync(shotsDir, { recursive: true });
            const png = path.join(shotsDir, "smoke.png");
            fs.rmSync(png, { force: true });
            const sm = spawnSync(process.execPath, [path.join(tools, "shot.mjs"), "data:text/html,<h1>relay smoke</h1>", png], { cwd, encoding: "utf8", timeout: 120_000 });
            const ok = sm.status === 0 && fs.existsSync(png) && fs.statSync(png).size > 0;
            st.verifier = ok ? { tools: I.TOOLS_DIR, shot: `${I.TOOLS_DIR}/shot.mjs`, kind: "playwright", status: "installed; smoke screenshot ok", detail: rel(png) } : { status: "failed", detail: "smoke test" };
            if (ok) { st.written.push(`${I.TOOLS_DIR}/package.json`, `${I.TOOLS_DIR}/shot.mjs`); st.applied.push("verifier tooling (playwright)"); }
            save();
            return text(ok ? `installed; smoke screenshot ${rel(png)} (${fs.statSync(png).size} bytes)\n${plan.notes.join("\n")}` : `smoke test FAILED\n${maskText(`${sm.stdout}\n${sm.stderr}`).slice(-1500)}\n${plan.notes.join("\n")}`);
          }
          case "baseline": {
            if (wsMode) return text("run baseline per repo: relay_init action=baseline repo=<name>");
            const d = detection();
            let cfg: any = {}; try { cfg = readJson(path.join(cwd, "relay.config.json")); } catch { /* none */ }
            const checks = { ...d.checks, ...(cfg.checks || {}) };
            if (!Object.keys(checks).length) return text("no checks detected; nothing to baseline");
            if (!(await ask("Run baseline checks?", `Runs (may take a while):\n${Object.entries(checks).map(([k, v]) => `${k}: ${v}`).join("\n")}`))) return text("declined");
            st.baseline = await I.runBaseline(cwd, checks, { evidenceDir: path.join(dir, "evidence") });
            save();
            fs.writeFileSync(path.join(dir, "baseline.json"), JSON.stringify(st.baseline, null, 2));
            return text(Object.entries(st.baseline).map(([k, v]: any) => `${k}: ${v.status}${v.evidence ? ` [${v.evidence}]` : ""}`).join("\n"));
          }
          case "commit": {
            if (wsMode) return text("nothing to commit: the workspace root is not a git repo (its files stay local). Commit per repo with repo=<name>.");
            const files = [...new Set<string>(st.written)].filter((f) => fs.existsSync(path.join(cwd, f)));
            if (!files.length) return text("nothing written by init; nothing to commit");
            if (!(await ask("Commit init files?", `Commit (no push): ${files.join(", ")}`))) return text("declined");
            execFileSync("git", ["add", "--", ...files], { cwd });
            for (const n of ["package.json", "package-lock.json", "shot.mjs"]) {
              const tf = path.join(cwd, I.TOOLS_DIR, n);
              if (fs.existsSync(tf)) execFileSync("git", ["add", "--", rel(tf)], { cwd });
            }
            const staged = execFileSync("git", ["diff", "--cached", "--name-only"], { cwd, encoding: "utf8" }).trim();
            if (!staged) return text("already committed");
            execFileSync("git", ["-c", "user.name=Relay", "-c", "user.email=relay@localhost", "commit", "-q", "-m", "chore: relay init (AGENTS.md, config, verifier tooling)\n\nCo-authored-by: Copilot App <223556219+Copilot@users.noreply.github.com>"], { cwd });
            return text(`committed ${execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd, encoding: "utf8" }).trim()}; nothing pushed`);
          }
          case "report": {
            const d = detection();
            let pf: any = null; try { pf = I.preflight(cwd); } catch { /* skip */ }
            let rep = I.renderReport({ preflight: pf, detection: d, applied: st.applied, skipped: st.skipped, verifier: st.verifier, baseline: st.baseline, notes: I.verifierPlan(d).notes });
            // the merged detection describes a single repo; the per-repo section below replaces it
            if (wsMode) rep = rep.replace(/## Detected[\s\S]*?(?=## Done)/, "");
            if (wsMode) rep += (WI.renderWorkspaceReportSection as any)(wsd0.repos.map((r: any) => (WI.repoInitStatus as any)(r)), wsDets());
            fs.mkdirSync(dir, { recursive: true });
            fs.writeFileSync(path.join(dir, "init-report.md"), rep);
            return text(rep);
          }
        }
      } catch (e: any) { return text(`error: ${e.message}`); }
      return text("unknown action");
    },
  });
  if (!IS_CHILD) initTool();

  if (!IS_CHILD) pi.registerTool({
    name: "relay_pr",
    label: "Open PRs",
    description: "Final step after finalize (phase done): push relay/<slug> and open one PR per affected repo with gh, bodies from pr.md / pr-<repo>.md, sibling PRs cross-linked, URLs recorded in state.prs. Actions: plan (read-only summary), open (asks the user to confirm first, regardless of autonomy; needs an interactive UI). Never forces, never pushes any branch except relay/<slug>, idempotent on resume. Disabled by relay.config.json pr.auto=false.",
    parameters: Type.Object({ action: StringEnum(["plan", "open"] as const) }),
    async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
      if (!slug) return text("error: no active feature (use harness_state open)");
      const cwd = rootOf(ctx);
      try {
        const st = readJson(stateFile(cwd));
        if (st.phase !== "done") return text(`error: relay_pr runs after finalize (phase is ${st.phase})`);
        const cfg = (PR.prConfig as any)(configOf(cwd));
        if (!cfg.auto) return text("PR creation is disabled (relay.config.json pr.auto=false). Use pr.md / pr-<repo>.md to open PRs manually.");
        const sums = st.workspace ? WS.repoSummaries(cwd, st.workspace) : null;
        const targets = (PR.prTargets as any)(st, path.join(cwd, featureDir()), sums);
        if (!targets.length) return text("nothing to open: no repo has commits on its feature branch");
        const plan = (PR.planPrs as any)({ targets, slug, existing: st.prs || {} });
        const summary = (PR.renderPlan as any)(plan);
        if (p.action === "plan") return text(summary);
        const blocked = plan.filter((x: any) => x.problems.length && !x.existing);
        if (!ctx.hasUI) return text(`error: opening PRs needs an interactive confirmation; PR text is in ${featureDir()}/pr*.md. Plan:\n${summary}`);
        humanNotify(cwd, "pr", "Confirm push and PR", "Relay is ready to push relay/" + slug + " and open PRs", slug);
        if (!(await ctx.ui.confirm("Push branches and open PRs?", `${summary}\n\nOnly relay/${slug} is pushed (no force). One PR per repo via gh.${blocked.length ? "\nRepos with problems will be skipped and reported." : ""}`))) return text("declined by the user; nothing pushed. PR text left in pr*.md");
        const title = (fs.readFileSync(path.join(cwd, featureDir(), "pr.md"), "utf8").match(/^# (.+)$/m)?.[1] ?? slug).replace(/\s*\(.*\)$/, "");
        const res = (PR.openPrs as any)({ targets, slug, title, existing: st.prs || {}, draft: cfg.draft, command: cfg.command, bases: cfg.bases });
        withState(cwd, (s: any) => {
          s.prs = s.prs || {};
          for (const r of res) if (r.url) s.prs[r.name || "_"] = { url: r.url, branch: r.branch, at: new Date().toISOString() };
        });
        const c = (commitArtefacts as any)(cwd, featureDir(), `relay: ${slug} record PR URLs`);
        const lines = res.map((r: any) => `- ${r.name || "repo"}: ${r.status}${r.url ? " " + r.url : ""}${r.error ? " (" + r.error + ")" : ""}${r.linkWarning ? " [" + r.linkWarning + "]" : ""}`);
        return text(`${lines.join("\n")}\nPR URLs recorded in state.prs${c.ok ? "" : " (artefact commit failed: " + c.error + ")"}. Failed repos keep their pr text in ${featureDir()}/pr*.md; fix the cause and run relay_pr open again (existing PRs are reused).`);
      } catch (e: any) { return text(`error: ${e.message}`); }
    },
  });
  pi.registerTool({
    name: "relay_approval",
    label: "User approval",
    description: "Ask the user to approve a gate (e.g. spec, design). The only way an approval becomes approved/rejected. Needs an interactive UI.",
    parameters: Type.Object({ name: Type.String(), message: Type.String({ description: "what is being approved and where to read it" }) }),
    async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
      if (!slug) return text("error: no active feature");
      if (autonomyLevel(configOf(rootOf(ctx))) === "autonomous") {
        withState(rootOf(ctx), (st: any) => { st.approvals[p.name] = "approved"; });
        return text(`${p.name}: AUTO-APPROVED (autonomy=autonomous; no human reviewed this). Proceed.`);
      }
      if (!ctx.hasUI) return text("error: no interactive UI; ask the user in chat and wait");
      humanNotify(rootOf(ctx), "approval", `Approve ${p.name}?`, p.message, slug);
      const ok = await ctx.ui.confirm(`Approve ${p.name}?`, p.message);
      withState(rootOf(ctx), (st: any) => { st.approvals[p.name] = ok ? "approved" : "rejected"; });
      return text(ok ? `${p.name}: approved` : `${p.name}: rejected; ask the user for feedback and loop`);
    },
  });

  pi.registerTool({
    name: "relay_checks",
    label: "Run checks",
    description: "Run the configured build/typecheck/lint/test commands (state.checks) and log output to evidence/. Ground truth; do not rely on agent claims.",
    parameters: Type.Object({ only: Type.Optional(Type.Array(Type.String(), { description: "check names (build, typecheck, lint, sast, test); in a workspace each applies to every repo" })), baseline: Type.Optional(Type.Boolean({ description: "record results as the baseline for this feature (run once on the base commit, before any worker); does not gate" })) }),
    async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
      if (!slug) return text("error: no active feature");
      const cwd = rootOf(ctx);
      const baseRecs: Record<string, any> = {};
      {
        // first run on the untouched base commit is the baseline automatically
        const s0 = readJson(stateFile(cwd));
        const repoInfos = Object.entries(s0.workspace?.repos || {}) as any[];
        const untouched = repoInfos.length ? repoInfos.every(([n, i]) => i.baseSha && headOf(path.join(cwd, n)) === i.baseSha) : !!s0.worktree?.baseSha && headOf(cwd) === s0.worktree.baseSha;
        if (!p.baseline && !p.only && untouched && !RG.loadBaselineChecks(path.join(cwd, featureDir()))) p = { ...p, baseline: true, auto: true };
      }
      const gatedCheck = async (cmd: string, dir: string, key: string, root: string, q: any) => {
        const base = RG.loadBaselineChecks(path.join(root, featureDir()))?.checks?.[key];
        const reruns = q.baseline ? 0 : Math.max(0, Number(configOf(root).checkReruns ?? 2));
        const tcfg = (configOf(root).rerun || {})[key.split(":").pop()!] || null;
        let units: string[] = [];
        let n = 0;
        const res = await RG.runWithReruns(async () => {
          const target = n++ > 0 && tcfg ? RG.unitRerunCommand(tcfg.command, units) : null;
          const r = await I.runShell(target || cmd, { cwd: dir, timeoutMs: 10 * 60_000 });
          if (n === 1 && tcfg) units = RG.failingUnits(`${r.stdout || ""}\n${r.stderr || ""}`, tcfg.unitPattern);
          return { ok: r.status === 0, r };
        }, reruns);
        const status = q.baseline ? (res.first.ok ? "pass" : "fail") : RG.classify({ ok: res.first.ok, reruns: res.again, baseline: base });
        const note = (res as any).runs.map((x: any, i: number) => `\n# RERUN ${i + 1}: ${x.ok ? "PASS" : "FAIL"}${tcfg && units.length ? ` (targeted: ${units.join(", ")})` : " (whole check)"}\n${x.r?.stdout || ""}${x.r?.stderr || ""}`).join("");
        return { r: (res.first as any).r, ok: !RG.blocks(status), rawOk: res.first.ok, status, note };
      };
      const wsRepos = Object.keys(readJson(stateFile(cwd)).workspace?.repos || {});
      if (wsRepos.length) {
        // workspace feature: run each repo's checks in its own worktree; results are keyed "<repo>:<check>" with that repo's HEAD
        const rows: string[] = [];
        const results: Record<string, any> = {};
        const configured: Record<string, string> = {};
        let allOk = true; const missing: string[] = [];
        for (const repo of wsRepos) {
          const rdir = path.join(cwd, repo);
          const cmds = WS.repoChecks(rdir, repo, configOf(cwd).checks) as Record<string, string>;
          for (const name of requiredChecks(cwd)) if (!cmds[name]) missing.push(`${repo}:${name}`);
          for (const name of ["build", "typecheck", "lint", "sast", "test"]) {
            if (!cmds[name] || (p.only && !p.only.includes(name))) continue;
            const key = `${repo}:${name}`;
            const g = await gatedCheck(cmds[name], rdir, key, cwd, p);
            const r = g.r; const ok = g.ok;
            allOk = allOk && ok;
            if (p.baseline) { baseRecs[key] = { ok: g.rawOk, digest: RG.digest(r.stdout + r.stderr), head: headOf(rdir) }; rows.push(`BASELINE ${g.rawOk ? "pass" : "FAIL"} ${key}`); continue; }
            configured[`${repo}:${name}`] = cmds[name];
            results[key] = { ok, status: g.status, at: new Date().toISOString(), head: headOf(rdir) };
            const log = maskText(`# RESULT: ${ok ? "PASS" : "FAIL"}\n$ ${cmds[name]}\n${r.stdout}\n${r.stderr}${(g as any).note || ""}`);
            const logRel = `${featureDir()}/evidence/checks-${repo}-${name}-${Date.now()}.log`;
            S.writeFileAtomic(path.join(cwd, logRel), log.slice(-20000));
            rows.push(`${RG.describe(g.status, key)} (${logRel})${ok ? "" : "\n" + log.slice(-1500)}`);
          }
        }
        if (p.baseline) { const stb = readJson(stateFile(cwd)); RG.saveBaselineChecks(path.join(cwd, featureDir()), stb.worktree?.baseSha || headOf(cwd), baseRecs); return text(`${p.auto ? "AUTO " : ""}BASELINE RECORDED on the untouched base commit; run relay_checks again after changes (pre-existing failures are excluded from later gates; only new failures block)\n${rows.join("\n")}`); }
        if (Object.keys(results).length) withState(cwd, (st: any) => {         st.checks = { ...st.checks, ...configured }; st.checkResults = { ...st.checkResults, ...results }; return "check results saved"; });
        const verdict = rows.length && !allOk ? "RED" : missing.length || !rows.length ? `NOT GREEN: required check(s) not configured: ${missing.join(", ") || "none ran"}. Configure relay.config.json checks (flat, or per repo: {"<repo>": {build,test,...}})` : "ALL GREEN";
        return text(`${verdict}\n${rows.join("\n")}`);
      }
      let checks = (readJson(stateFile(cwd)).checks || {}) as Record<string, string>;
      if (!Object.keys(checks).length && configOf(cwd).checks && typeof configOf(cwd).checks === "object" && Object.values(configOf(cwd).checks).every((v) => typeof v === "string")) { // workspace configs nest checks per repo; those are not a flat state.checks
        checks = configOf(cwd).checks; // written by /relay-init
        withState(cwd, (st: any) => { st.checks = checks; return "checks from relay.config.json"; });
      }
      const rows: string[] = [];
      let allOk = true;
      const results: Record<string, any> = {};
      for (const name of ["build", "typecheck", "lint", "sast", "test"]) {
        if (!checks[name] || (p.only && !p.only.includes(name))) continue;
        const g = await gatedCheck(checks[name], cwd, name, cwd, p);
        const r = g.r; const ok = g.ok;
        allOk = allOk && ok;
        if (p.baseline) { baseRecs[name] = { ok: g.rawOk, digest: RG.digest(r.stdout + r.stderr), head: headOf(cwd) }; rows.push(`BASELINE ${g.rawOk ? "pass" : "FAIL"} ${name}`); continue; }
        results[name] = { ok, status: g.status, at: new Date().toISOString(), head: headOf(cwd) };
        const log = maskText(`# RESULT: ${ok ? "PASS" : "FAIL"}\n$ ${checks[name]}\n${r.stdout}\n${r.stderr}${(g as any).note || ""}`);
        const logRel = `${featureDir()}/evidence/checks-${name}-${Date.now()}.log`;
        S.writeFileAtomic(path.join(cwd, logRel), log.slice(-20000));
        rows.push(`${RG.describe(g.status, name)} (${logRel})${ok ? "" : "\n" + log.slice(-1500)}`);
      }
      if (p.baseline) { const stb = readJson(stateFile(cwd)); RG.saveBaselineChecks(path.join(cwd, featureDir()), stb.worktree?.baseSha || headOf(cwd), baseRecs); return text(`${p.auto ? "AUTO " : ""}BASELINE RECORDED on the untouched base commit; run relay_checks again after changes (pre-existing failures are excluded from later gates; only new failures block)\n${rows.join("\n")}`); }
      if (Object.keys(results).length) withState(cwd, (st: any) => { st.checkResults = { ...st.checkResults, ...results }; return "check results saved"; });
      const missing = requiredChecks(cwd).filter((n) => !checks[n]);
      const verdict = rows.length && !allOk ? "RED" : missing.length || !rows.length ? `NOT GREEN: required check(s) not configured: ${missing.join(", ") || "none ran"}. Set with harness_state action=checks (commands: {build,typecheck,lint,sast,test})` : "ALL GREEN";
      return text(`${verdict}\n${rows.join("\n")}`);
    },
  });

  pi.registerTool({
    name: "relay_secret_scan",
    label: "Secret scan",
    description: "Heuristic secret scan of .ai/ and the staged diff. Run before committing.",
    parameters: Type.Object({}),
    async execute(_id: string, _p: any, _s: any, _u: any, ctx: any) {
      const cwd = rootOf(ctx);
      const hits: string[] = [];
      const walk = (d: string) => {
        for (const e of fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }) : []) {
          const f = path.join(d, e.name);
          if (e.isDirectory()) walk(f);
          else if (fs.statSync(f).size < 1_000_000) {
            for (const h of scanText(fs.readFileSync(f, "utf8"))) hits.push(`${posix(path.relative(cwd, f))}:${h.line} ${h.rule}`);
          }
        }
      };
      walk(path.join(cwd, ".ai"));
      try { for (const h of scanText(git(cwd, "diff", "--cached"))) hits.push(`staged diff:${h.line} ${h.rule}`); } catch { /* no git */ }
      return text(hits.length ? `SECRETS SUSPECTED (values not shown):\n${hits.join("\n")}` : "clean (heuristic)");
    },
  });

  const TaskSchema = Type.Object({
    agent: Type.String(),
    brief: Type.Object({
      objective: Type.String(),
      outputFormat: Type.Optional(Type.String()),
      guidance: Type.String(),
      boundaries: Type.String(),
      inputs: Type.Array(Type.String(), { description: "full artefact paths" }),
    }),
    step: Type.Optional(Type.String({ description: "state step id for write-ahead tracking" })),
    slice: Type.Optional(Type.String({ description: "plan.json slice id (implementors)" })),
    lane: Type.Optional(Type.String({ description: "fan-out lane: research topic (relay-researcher -> research-<lane>.md) or review lens (relay-reviewer -> reports/review-<lane>.json); kebab-case" })),
    outputs: Type.Optional(Type.Array(Type.String(), { description: "expected output files, hashed into state on success" })),
    repo: Type.Optional(Type.String({ description: "workspace /relay-init only (relay-repo-scout): child repo directory to scout, so several scouts run in parallel in one call" })),
  });

  const subagentTool: any = {
    name: "relay_subagent",
    label: "Relay sub-agent",
    description: "Run relay-* worker agents as isolated pi processes. mode: single (1 task), parallel (read-only agents, or implementors only if plan.json proves independence), chain (sequential; {previous} in later brief fields is replaced by prior output). background=true returns immediately and delivers the results as a follow-up message when the batch finishes, so the user can keep talking to you meanwhile (needs an interactive UI; otherwise it runs in the foreground). Do not start the next pipeline step until the completion message arrives.",
    promptSnippet: "Delegate to a relay-* worker agent with a structured brief",
    parameters: Type.Object({
      mode: StringEnum(["single", "parallel", "chain"] as const),
      tasks: Type.Array(TaskSchema, { minItems: 1 }),
      background: Type.Optional(Type.Boolean({ description: "run in the background and notify on completion (default: relay.config.json background, else false)" })),
    }),
    async execute(_id: string, p: any, signal: any, _u: any, ctx: any, onStarted?: () => void) {
      if (!slug) return text("error: no active feature; call harness_state init/open first");
      uiCtx = ctx;
      const cwd = rootOf(ctx);
      const wsMark = readMarker(cwd);
      const wsNames: string[] | null = wsMark?.repos?.length ? wsMark.repos : null;
      // lazily create the repo's feature worktree inside the container and record it in state.workspace
      const attachRepo = (c: string, repo: string) => {
        if (!wsNames!.includes(repo)) throw new Error(`unknown repo "${repo}" (workspace repos: ${wsNames!.join(", ")})`);
        const known = readJson(stateFile(c)).workspace?.repos?.[repo];
        const wt = WS.ensureRepoWorktree(wsMark.root, c, slug!, repo, { base: known?.base && known.base !== "HEAD" ? known.base : undefined, repoPath: known?.path });
        if (!known || (!known.baseSha && wt.baseSha)) withState(c, (st: any) => { st.workspace = st.workspace || { root: wsMark.root, repos: {} }; st.workspace.repos[repo] = { ...(known || {}), path: known?.path || path.join(wsMark.root, repo), branch: wt.branch, base: known?.base || wt.base, ...(wt.baseSha ? { baseSha: wt.baseSha } : {}) }; return "repo attached"; });
      };
      const wantBg = (p.background ?? configOf(cwd).background ?? false) && ctx.hasUI && !onStarted;
      if (wantBg) {
        const hasImpl = p.tasks.some((t: any) => t.agent === "relay-implementor");
        if (hasImpl && [...batches.values()].some((b) => b.hasImpl)) return text("error: an implementor batch is already running in the background; wait for its completion message");
        const id = `b${Date.now().toString(36)}`;
        const ac = new AbortController();
        let started!: () => void;
        const startedP = new Promise<null>((r) => { started = () => r(null); });
        const desc = p.tasks.map((t: any) => `${t.agent}${t.lane || t.slice ? `(${t.lane || t.slice})` : ""}`).join(", ");
        const doneP = Promise.resolve(subagentTool.execute(_id, { ...p, background: false }, ac.signal, _u, ctx, started))
          .catch((e: any) => text(`error: ${e?.message || e}`));
        const first = await Promise.race([startedP, doneP]);
        if (first) return first;
        batches.set(id, { ac, desc, hasImpl, startedAt: Date.now() });
        doneP.then((res: any) => {
          batches.delete(id);
          touch();
          const body = res?.content?.map((c: any) => c.text).join("\n") ?? "";
          try {
            orch.wakeAt = Date.now(); orch.wakeWho = desc; orchMark();
            pi.sendMessage({ customType: "relay-batch-done", display: true, content: `Background batch ${id} finished (${desc}):\n\n${body}` }, { deliverAs: "followUp", triggerTurn: !pausedNow });
          } catch { /* session already gone */ }
        });
        touch();
        return text(`Started background batch ${id}: ${desc}. You will receive a completion message with the worker results; until then you are free to answer the user (relay_jobs list/tail shows live progress). Do not start the next pipeline step before it arrives.`);
      }
      const agents = loadAgents().filter((a) => a.name !== "relay");
      if (p.mode === "single" && p.tasks.length !== 1) return text("error: single mode needs exactly one task");
      if (pausedNow) return text("error: Relay is paused (/relay-pause). Do not launch workers; tell the user to run /relay-resume or ask you to resume.");
      let budgetNote = "";
      {
        const { state: bst } = S.loadState(stateFile(cwd), schema("state"));
        const effBudget = withExtra(budgetOf(cwd), extraCalls(path.join(cwd, featureDir())));
        const bp = bst ? (budgetProblem as any)(bst, effBudget, p.tasks.length) : null;
        if (bp) return text(`error: budget exhausted: ${bp}. Stop and ask the user whether to extend it (harness_state action=budget_extend count=N, or raise relay.config.json budget).`);
        const bw = bst ? (budgetWarning as any)(bst, effBudget) : null;
        if (bw) budgetNote = bw;
      }
      const lp = (laneProblem as any)(p.tasks);
      if (lp) return text(`error: ${lp}`);
      let plan: any;
      const planPath = path.join(cwd, featureDir(), "plan.json");
      const needPlan = p.tasks.some((t: any) => t.agent === "relay-implementor");
      if (needPlan) {
        if (!fs.existsSync(planPath)) return text("error: plan.json missing");
        plan = readJson(planPath);
        const errs = [...validate(schema("plan"), plan), ...(validate(schema("plan"), plan).length ? [] : [...checkPlan(plan), ...(wsNames ? WS.checkWorkspacePlan(plan, wsNames) : [])])];
        if (errs.length) return text(`error: plan.json invalid:\n${errs.join("\n")}`);
      }
      if (wsNames && fs.existsSync(planPath)) {
        // reviewers/verifiers/fixers must see every repo the plan touches
        try { for (const r of readJson(planPath).repos || []) attachRepo(cwd, r); } catch (e: any) { return text(`error: ${e.message}`); }
      }
      if (p.mode === "parallel" && p.tasks.filter((t: any) => t.agent === "relay-implementor").length) {
        const slices = p.tasks.map((t: any) => t.slice);
        const wave = plan.order.find((w: string[]) => slices.every((s: string) => w.includes(s)));
        if (p.tasks.some((t: any) => t.agent !== "relay-implementor") || !wave || !plan.independence.parallelizable) {
          return text("error: parallel implementors need (1) every task to be relay-implementor, (2) all slices in one wave of plan.json order, and (3) independence.parallelizable=true in plan.json (declare it only if the slices touch disjoint files). Otherwise run them sequentially (mode single/chain).");
        }
      }

      const okSlices: Record<string, boolean> = {};
      const prev: string[] = [];
      const runTask = async (t: any, i: number) => {
        const agent = agents.find((a) => a.name === t.agent);
        if (!agent) return `error: unknown agent ${t.agent}. Available: ${agents.map((a) => a.name).join(", ")}`;
        // Tolerate bare names ("spec.md") and absolute paths; normalize to repo-relative.
        t.brief.inputs = t.brief.inputs.map((f: string) => {
          for (const c of [path.resolve(cwd, f), path.resolve(cwd, featureDir(), f), path.resolve(cwd, featureDir(), path.basename(f))]) {
            if (fs.existsSync(c)) return posix(path.relative(cwd, c));
          }
          return f;
        });
        const missing = t.brief.inputs.filter((f: string) => !fs.existsSync(path.resolve(cwd, f)));
        if (missing.length) return `error: input files missing: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? ` (+${missing.length - 5} more)` : ""}. Paths are relative to the worktree root, e.g. ${featureDir()}/spec.md`;
        let ownedGlobs: string[] = [];
        if (t.agent === "relay-implementor") {
          const sl = plan.slices.find((s: any) => s.id === t.slice);
          if (!sl) return `error: unknown slice ${t.slice}. Set task.slice to one of: ${plan.slices.map((s: any) => s.id).join(", ")}`;
          const fix = ["merged", "failed"].includes(readJson(stateFile(cwd)).slices?.[sl.id]?.status);
          ownedGlobs = (ownedFor as any)(cwd, featureDir(), sl, { fixPass: fix });
        }
        const lf = path.join(cwd, ".ai", "lessons.md");
        const lessons = fs.existsSync(lf) ? lessonsFor(fs.readFileSync(lf, "utf8"), t.agent) : [];
        const sub = (s: string) => s.replaceAll("{previous}", prev[i - 1] ?? "");
        const b = t.brief;
        const required = requiredOutputs(t.agent, featureDir(), t.slice, t.lane);
        const task = [
          `## Objective\n${sub(b.objective)}`,
          `## Output format\n${sub(b.outputFormat || "A concise report in markdown: what you did, evidence, open issues.")}`,
          `## Tools and sources\n${sub(b.guidance)}`,
          `## Boundaries\n${sub(b.boundaries)}`,
          `## Inputs (read in full)\n${b.inputs.map((f: string) => `- ${f}`).join("\n")}`,
          `## Lessons for your role\n${lessons.map((l: any) => `- ${l.symptom} => ${l.rule}`).join("\n") || "(none)"}`,
          required.length ? `## Required output files (authoritative; override any other file names above)\nWrite exactly these files with the write tool, relative to the working directory:\n${required.map((f) => `- ${f}`).join("\n")}\nThe task is not done until each exists on disk.` : "",
          t.agent === "relay-spec-writer" ? `## holdout/scenarios.json (hidden from implementors and reviewer; only the verifier will read it) must validate against this JSON Schema: at least 3 end-to-end behavioural user stories that are DIFFERENT from the visible features.json scenarios (cover edge cases, error paths and cross-feature flows; do not restate visible scenarios)\n\`\`\`json\n${JSON.stringify(schema("holdout"))}\n\`\`\`` : "",
          t.agent === "relay-verifier" && configOf(cwd).verifier?.shot ? `## Browser tooling (installed by /relay-init)\nFor browser UIs use Playwright via the pre-installed helper (absolute paths; the tools dir is not inside feature worktrees): node ${path.join(cwd, configOf(cwd).verifier.shot)} <url> <out.png>. For custom flows, write scripts under verify-tools/ that import from ${path.join(cwd, configOf(cwd).verifier.tools || ".relay/tools", "node_modules", "playwright")}. Save screenshots as evidence files.` : "",
          t.agent === "relay-verifier" ? `## holdout/results.json: after running every scenario in holdout/scenarios.json black-box, write holdout/results.json (schema below) with one result per scenario; pass requires non-empty evidence files; list each evidence path in 'evidence' relative to the repo/worktree root, i.e. ${featureDir()}/holdout/evidence/<file>. On failure set 'symptom' to a one-line observed behaviour (no steps; the orchestrator relays it to implementors).\n\`\`\`json\n${JSON.stringify(schema("holdout-results"))}\n\`\`\`` : "",
          t.agent === "relay-architect" ? `## plan.json must validate against this JSON Schema exactly (no extra properties; slice ids kebab-case; contracts are objects {name,pinned,location}; slice.contracts are strings; slices need dependsOn; every slice that changes code lists its test file(s) in slice.tests; slices in the SAME wave of order must have completely disjoint files.own (if two slices touch the same file, put them in separate waves, one slice per wave, in dependency order) and a wave with 2+ slices requires independence.parallelizable=true, otherwise use one slice per wave; top-level needs contracts, slices, order (array of arrays of slice ids), independence)\n\`\`\`json\n${JSON.stringify(schema("plan"))}\n\`\`\`` : "",
          t.agent === "relay-reviewer" && t.lane ? `## Review lens: ${t.lane}\nReview ONLY through this lens. Checklist: ${(LENS_CHECKLISTS as any)[t.lane] || "apply the lens named above"}.\nWrite ${featureDir()}/reports/review-${t.lane}.json (JSON only, no markdown) validating against this schema with lens="${t.lane}". Every finding needs a citation "path:line" (e.g. src/app.js:42) or it is dropped. Severity rubric: blocker/major ONLY for a user-visible or behavioural defect, data loss, security hole or a violation of spec.md; everything else (style, naming, hypothetical edge cases, polish) is minor/advisory. Use an empty findings array if clean.${(priorReviewBrief as any)(cwd, featureDir())}\n\`\`\`json\n${JSON.stringify(schema("review-lens"))}\n\`\`\`` : "",
          t.agent === "relay-doc-reviewer" && t.lane ? (() => { const li: any = DR.laneInfo(t.lane); if (!li) return ""; return `## Document review: ${li.doc} through the "${li.lens}" lens\nDocument under review (read in full): ${DR.docFiles(li.doc).map((n: string) => `${featureDir()}/${n}`).join(", ")}${li.doc === "design" ? `; the approved spec ${featureDir()}/spec.md is the referenced context` : ""}.\nChecklist: ${(DR.DOC_LENS_CHECKLISTS as any)[li.lens]}\nWrite ${featureDir()}/reports/docreview-${t.lane}.json (JSON only) with doc="${li.doc}", lens="${li.lens}"${li.lens === "comprehension" ? ", and a real \"paraphrase\" of what the document says" : ""}. Each finding: severity (blocker/major/minor), scope (section heading or path:line), title, rationale, recommendation. Use an empty findings array if clean. You see only the document, never the conversation.\n\`\`\`json\n${JSON.stringify(schema("docreview-lens"))}\n\`\`\``; })() : "",
          t.agent === "relay-researcher" && t.lane ? `## Research topic: ${t.lane}\nCover ONLY this topic; other researchers cover the rest in parallel. Write ${featureDir()}/research-${t.lane}.md. Every claim cites path:line.` : "",
          t.agent === "relay-verifier" && wsNames && Object.keys(readJson(stateFile(cwd)).workspace?.repos || {}).length > 1 ? `## Cross-repo verification (required)\nThis feature changes ${Object.keys(readJson(stateFile(cwd)).workspace.repos).join(" + ")}. Besides per-repo checks, run at least one scenario end to end ACROSS the repos: start the producing service from its worktree (${Object.keys(readJson(stateFile(cwd)).workspace.repos).join(", ")} are directories in your cwd; producers before consumers, ephemeral or free ports, never a port already in use), then drive the consuming repo's real client/UI against it over real HTTP/IPC. Use each repo's run command from its AGENTS.md (a worktree has no node_modules: install into a sandbox or reuse the main checkout's, and record it in toolsInstalled). Always stop what you started. Save the evidence as evidence/xrepo-<scenario>.json (or .png/.log) including each repo's HEAD sha, the command lines, ports and the raw request/response. If the services cannot be run together, mark those scenarios blocked with the reason; do not substitute mocks and call it cross-repo.` : "",
          wsNames ? `## Workspace (multi-repo) feature\nYour working directory is the feature container; each repo is a git worktree directory inside it: ${wsNames.join(", ")} (only repos the plan touches exist there). Every path is repo-qualified, e.g. ${wsNames[0]}/src/x.js. Main checkouts (read-only reference for research/design) are at ${wsMark.root}${path.sep}<repo>. Implementors: change files ONLY inside your slice's repo dir and commit inside that repo dir (git -C <repo> ...). Never commit at the container root.` : "",
          `Feature dir: ${featureDir()}${t.slice ? `\nSlice: ${t.slice}` : ""}${t.lane ? `\nLane: ${t.lane}` : ""}`,
        ].filter(Boolean).join("\n\n");
        if (t.step) withState(cwd, (st: any) => S.beginStep(st, t.step, { agent: t.agent, inputs: b.inputs }));
        if (t.slice) withState(cwd, (st: any) => { st.slices[t.slice] = { ...(st.slices[t.slice] || {}), status: "running" }; });
        const planProblems = () => {
          if (t.agent !== "relay-architect") return [] as string[];
          try {
            const pl = JSON.parse(fs.readFileSync(path.join(cwd, featureDir(), "plan.json"), "utf8"));
            const e = validate(schema("plan"), pl);
            if (e.length) return e;
            const cp = [...checkPlan(pl), ...(wsNames ? WS.checkWorkspacePlan(pl, wsNames) : [])];
            if (cp.length) return cp;
            return pl.slices.filter((s: any) => s.kind !== "baseline").flatMap((s: any) => testGate([...s.files.own, ...(s.tests || [])]).map(() => `slice ${s.id}: owns code but lists no test file; add its test file(s) (e.g. test/<name>.test.js) to slice.tests`));
          } catch (e: any) { return [`plan.json unreadable: ${e.message}`]; }
        };
        if (wsNames && t.agent === "relay-implementor" && !t.__wt) {
          try { attachRepo(cwd, plan.slices.find((s: any) => s.id === t.slice).repo); } catch (e: any) { return `error: ${e.message}`; }
        }
        if (t.agent === "relay-repo-scout" && t.repo && !t.__wt) {
          const rd = path.resolve(ctx.cwd || process.cwd(), t.repo);
          if (!fs.existsSync(path.join(rd, ".git"))) return `error: scout repo "${t.repo}" is not a git repo directory under ${ctx.cwd}`;
          for (const sub of ["evidence", "reports"]) fs.mkdirSync(path.join(rd, featureDir(), sub), { recursive: true });
          t.__wt = rd;
        }
        const wcwd: string = t.__wt || cwd;
        const wipRestored: string[] = [];
        const taskHead = safe(() => git(wcwd, "rev-parse", "HEAD"));
        const taskHeads: Record<string, string> = wsNames ? WS.snapshotHeads(wcwd, wsNames) : {};
        const reverted: string[] = [];
        if (t.agent === "relay-implementor" && t.slice) for (const d of wsNames ? wsNames.map((n: string) => path.join(wcwd, n)) : [wcwd]) { try { if (fs.existsSync(path.join(d, ".git")) && (restoreWip as any)(d, `${slug}--${t.slice}`)) wipRestored.push(path.basename(d)); } catch { /* best effort */ } }
        const allowedFile = (f: string) => f.startsWith(".ai/") || matchesAny(ownedGlobs, f);
        const testProblems = () => {
          if (t.agent !== "relay-implementor" || plan.slices.find((s: any) => s.id === t.slice)?.kind === "baseline") return [] as string[];
          const ch = wsNames ? WS.changedSinceRepos(wcwd, taskHeads) : changedSince(wcwd, taskHead);
          return testGate([...ch].filter((f: string) => matchesAny(ownedGlobs, f)));
        };
        const scoutProblemsFn = () => {
          if (t.agent !== "relay-repo-scout" || !required.every((f) => fs.existsSync(path.join(wcwd, f)))) return [] as string[];
          let report: any = null;
          try { report = JSON.parse(fs.readFileSync(path.join(wcwd, featureDir(), "scout-report.json"), "utf8")); } catch { /* reported below */ }
          return I.scoutProblems({ report, draft: fs.readFileSync(path.join(wcwd, featureDir(), "agents-draft.md"), "utf8"), cwd: wcwd }) as string[];
        };
        const problems = () => {
          if (wsNames) reverted.push(...WS.enforceOwnershipRepos(wcwd, taskHeads, allowedFile));
          else if (taskHead) reverted.push(...(enforceOwnership as any)(wcwd, taskHead, allowedFile).reverted);
          return [
            ...testProblems(),
            ...required.filter((f) => !fs.existsSync(path.join(wcwd, f))).map((f) => `missing output ${f}`),
            ...scoutProblemsFn(),
            ...(required.every((f) => fs.existsSync(path.join(wcwd, f))) ? planProblems() : []),
          ];
        };
        const tj = trackJob(cwd, t, agent);
        const wsignal = tj.signal(signal);
        let r = await runAgent({
          cwd: wcwd, agent, task, signal: wsignal, ...tj.hooks(1),
          env: { RELAY_ROLE: agent.name, RELAY_FEATURE: slug!, RELAY_OWNED: JSON.stringify(ownedGlobs) },
        });
        let probs = problems();
        for (let attempt = 0; attempt < 2 && r.exitCode === 0 && probs.length; attempt++) {
          // automatic retries with concrete feedback
          r = await runAgent({
            cwd: wcwd, agent, signal: wsignal, ...tj.hooks(attempt + 2, probs[0]),
            task: `${task}\n\n## Previous attempt failed validation. Fix exactly this and write the files to disk:\n${probs.map((x) => `- ${x}`).join("\n")}`,
            env: { RELAY_ROLE: agent.name, RELAY_FEATURE: slug!, RELAY_OWNED: JSON.stringify(ownedGlobs) },
          });
          probs = problems();
        }
        withState(cwd, (st: any) => { (addUsage as any)(st, agent.name, r); return "usage"; });
        const ranOk = r.exitCode === 0 && r.stopReason !== "error";
        const absent = probs;
        const ok = ranOk && absent.length === 0;
        tj.finish(wsignal.aborted ? "cancelled" : ok ? "done" : "failed");
        if (wsignal.aborted) {
          // cancelled mid-run: nothing is half-recorded; the step/slice is re-runnable
          withState(cwd, (st: any) => { if (t.step) S.finishStep(st, t.step, { status: "interrupted", outputs: [], error: "cancelled" }); if (t.slice) st.slices[t.slice] = { ...(st.slices[t.slice] || {}), status: "interrupted" }; return "cancelled"; });
          if (t.slice && t.agent === "relay-implementor") for (const d of wsNames ? wsNames.map((n: string) => path.join(wcwd, n)) : [wcwd]) {
            // park half-written edits so the re-run (or a later merge) does not trip over them
            if (fs.existsSync(path.join(d, ".git"))) { try { (saveWip as any)(d, `${slug}--${t.slice}`); } catch { /* best effort */ } }
          }
          return `### ${t.agent}${t.slice ? ` (${t.slice})` : ""} CANCELLED (${tj.stalledReason() ? `STALLED: ${tj.stalledReason()}; ` : ""}interrupted; re-run it, optionally with a narrower brief)`;
        }
        if (t.agent === "relay-implementor") {
          const srepo: string | undefined = wsNames ? plan.slices.find((s: any) => s.id === t.slice).repo : undefined;
          if (wsNames) (WS.commitSliceLeftoversWs as any)(wcwd, t.slice, srepo, featureDir());
          else (commitSliceLeftovers as any)(wcwd, t.slice, featureDir());
          okSlices[t.slice] = ok;
          if (!t.__wt) withState(cwd, (st: any) => { st.slices[t.slice] = ok ? { status: "merged", commit: safe(() => git(srepo ? path.join(cwd, srepo) : cwd, "rev-parse", "HEAD")), ...(srepo ? { repo: srepo } : {}) } : { status: "failed", ...(srepo ? { repo: srepo } : {}) }; });
        }
        if (t.step) {
          const outs = Array.from(new Set([...(t.outputs || []), ...required]));
          const outputs = outs.filter((f: string) => fs.existsSync(path.join(wcwd, f)))
            .map((f: string) => ({ path: posix(f), sha256: S.sha256File(path.join(wcwd, f)) }));
          withState(cwd, (st: any) => { S.finishStep(st, t.step, { status: ok ? "done" : "failed", outputs, error: ok ? undefined : (absent.length ? `missing outputs: ${absent.join(", ")}` : r.errorMessage || r.stderr.slice(-500)) }); if (t.agent === "relay-verifier" && ok) S.bump(st, "verify-rounds", capsOf(configOf(cwd)).verify); return "ok"; });
        }
        if (!ok) humanNotify(cwd, "failed", `Worker failed: ${t.agent}${t.step ? ` (${t.step})` : ""}`, String(absent.length ? `missing outputs: ${absent.join(", ")}` : r.errorMessage || (r.stderr || "").slice(-200)), slug);
        prev[i] = r.output;
        const missNote = absent.length ? `\nMISSING REQUIRED OUTPUTS: ${absent.join(", ")}. Re-run this worker; do not proceed.` : "";
        const xrepoNote = (t.agent === "relay-verifier" && wsNames && Object.keys(readJson(stateFile(cwd)).workspace?.repos || {}).length > 1 && !(fs.existsSync(path.join(wcwd, featureDir(), "evidence")) && fs.readdirSync(path.join(wcwd, featureDir(), "evidence")).some((n: string) => /^xrepo-/.test(n)))) ? `\nNO CROSS-REPO EVIDENCE: no evidence/xrepo-* file. Re-run the verifier with an explicit cross-repo scenario, or accept it only with a recorded blocked reason.` : "";        const wipNote = wipRestored.length ? `\nRESTORED WIP from the interrupted earlier run (${wipRestored.join(", ")}); review it, finish the slice, do not start over.` : "";
        const revNote = reverted.length ? `\nHARNESS REVERTED out-of-ownership changes: ${(summarizeReverts as any)(reverted, configOf(cwd).generated || [])}` : "";
        return `### ${t.agent}${t.slice ? ` (${t.slice})` : ""} exit=${r.exitCode}${ok ? "" : " FAILED"}\n${r.output || r.stderr.slice(-800)}${missNote}${revNote}${wipNote}${xrepoNote}`;
      };

      // Parallel implementors each get their own worktree (sub-branch of the feature branch).
      const useSliceWt = p.mode === "parallel" && p.tasks.filter((t: any) => t.agent === "relay-implementor").length > 1;
      let preface = "";
      if (useSliceWt) {
        const cp = (commitArtefacts as any)(cwd, featureDir(), `relay: checkpoint ${slug} artefacts before parallel slices`);
        if (!cp.ok) return text(`error: cannot checkpoint artefacts for slice worktrees: ${cp.error}`);
        for (const t of p.tasks) {
          try {
            const srepo = wsNames ? plan.slices.find((s: any) => s.id === t.slice).repo : undefined;
            if (srepo) attachRepo(cwd, srepo);
            t.__wt = srepo ? WS.addSliceWorktreeWs(cwd, slug!, t.slice, srepo).path : (addSliceWorktree as any)(cwd, slug, t.slice).path;
          }
          catch (e: any) { return text(`error: cannot create worktree for slice ${t.slice}: ${e.message}`); }
          withState(cwd, (st: any) => { st.slices[t.slice] = { status: "running", worktree: t.__wt }; });
        }
      }

      onStarted?.();
      let results: string[];
      if (p.mode === "chain") { results = []; for (let i = 0; i < p.tasks.length; i++) results.push(await runTask(p.tasks[i], i)); }
      else results = await mapLimit<any, string>(p.tasks, 4, runTask);

      if (useSliceWt) {
        const order: string[] = plan.order.flat().filter((s: string) => p.tasks.some((t: any) => t.slice === s && okSlices[s]));
        const repoOf = (s: string) => plan.slices.find((x: any) => x.id === s)?.repo;
        const { merged, conflicts } = wsNames
          ? WS.mergeSlicesWs(cwd, slug!, order.map((s) => ({ slice: s, repo: repoOf(s) })))
          : (mergeSlices as any)(cwd, slug, order);
        for (const m of merged) {
          withState(cwd, (st: any) => { st.slices[m.slice] = { status: "merged", commit: m.commit, ...(wsNames ? { repo: repoOf(m.slice) } : {}) }; });
          if (wsNames) WS.removeSliceWorktreeWs(cwd, slug!, m.slice, repoOf(m.slice), { deleteBranch: true });
          (removeSliceWorktree as any)(cwd, slug, m.slice, { deleteBranch: true });
        }
        for (const c of conflicts) withState(cwd, (st: any) => { st.slices[c.slice] = { status: "failed", worktree: p.tasks.find((t: any) => t.slice === c.slice)?.__wt }; });
        for (const t of p.tasks) if (!okSlices[t.slice]) withState(cwd, (st: any) => { st.slices[t.slice] = { status: "failed", worktree: t.__wt }; });
        preface = `SLICE MERGE (deterministic plan order): merged=[${merged.map((m: any) => m.slice).join(", ")}]` +
          (conflicts.length ? `; CONFLICTS (merge aborted, branch relay/${slug}--<slice> and worktree kept): ${conflicts.map((c: any) => `${c.slice}[${c.files.join(", ")}]`).join("; ")}. Re-delegate the conflicting slice sequentially (single mode) after fixing the plan's file ownership.` : "") +
          (p.tasks.some((t: any) => !okSlices[t.slice]) ? `; failed slices (not merged, worktrees kept): ${p.tasks.filter((t: any) => !okSlices[t.slice]).map((t: any) => t.slice).join(", ")}` : "") + "\n\n";
      }

      const strays: string[] = (quarantineStrays as any)(cwd, featureDir());
      const strayNote = strays.length ? `\n\nSTRAY FILES moved to ${featureDir()}/_quarantine/ (not in the allowed artefact layout): ${strays.join(", ")}` : "";
      return text(preface + results.join("\n\n") + strayNote + (budgetNote ? `\n\n${budgetNote}` : ""));
    },
  };
  pi.registerTool(subagentTool);

  // ---- Live status UI, worker registry, background batches ----
  const batches = new Map<string, { ac: AbortController; desc: string; hasImpl: boolean; startedAt: number }>();
  let uiCtx: any;
  let pausedNow = false;
  let view: { slug: string; root: string } | undefined; // unfinished feature found on disk (display only; does not activate guards)
  let lastKey = "";
  let timer: ReturnType<typeof setInterval> | undefined;
  let jobSeq = 0;
  const target = () => (slug ? { slug, root: root ?? uiCtx?.cwd ?? process.cwd() } : view);

  const refresh = () => {
    try {
      if (!uiCtx?.hasUI) return;
      const t = target();
      if (!t) {
        if (lastKey !== "idle") { lastKey = "idle"; uiCtx.ui.setWidget("relay-pipeline", undefined); uiCtx.ui.setWidget("relay-steps", undefined, { placement: "belowEditor" }); uiCtx.ui.setStatus("relay", "relay idle (no active feature)"); }
        return;
      }
      const { state } = S.loadState(path.join(t.root, ".ai", t.slug, "state.json"), schema("state"));
      if (!state) return;
      let plan: any = null;
      try { plan = readJson(path.join(t.root, ".ai", t.slug, "plan.json")); } catch { /* no plan yet */ }
      const jobs = reconcileJobs(readJobs(runtimeDir(t.root, t.slug)));
      const snap = buildSnapshot({ state, plan, jobs });
      const w = Math.max(40, (process.stdout.columns || 100) - 2);
      const top = renderTop(snap, w, { color: !process.env.NO_COLOR }), bottom = renderBottom(snap, w, { color: !process.env.NO_COLOR, maxRows: Math.max(3, (process.stdout.rows || 30) - 22) });
      const key = JSON.stringify([top, bottom]);
      if (key === lastKey) return;
      lastKey = key;
      uiCtx.ui.setWidget("relay-pipeline", top);
      uiCtx.ui.setWidget("relay-steps", bottom, { placement: "belowEditor" });
      uiCtx.ui.setStatus("relay", `relay ${snap.phase}${snap.running ? ` ●${snap.running}` : ""}`);
    } catch { /* the status UI must never break the run */ }
  };
  let pending: ReturnType<typeof setTimeout> | undefined;
  const touch = () => { if (!pending) pending = setTimeout(() => { pending = undefined; refresh(); }, 250); };

  // One job record per worker invocation (retries reuse it); persisted in the worktree's git dir.
  const trackJob = (cwd: string, t: any, agent: any) => {
    const dir = runtimeDir(cwd, slug!);
    const id = `${Date.now().toString(36)}${(jobSeq++).toString(36)}-${agent.name.replace(/^relay-/, "")}`;
    const logFile = path.join(dir, "logs", `${id}.jsonl`);
    let phase = "";
    try { phase = readJson(stateFile(cwd)).phase; } catch { /* ignore */ }
    let job: any = {
      id, agent: agent.name, label: [agent.name.replace(/^relay-/, ""), t.lane || t.slice].filter(Boolean).join(":"),
      phase, step: t.step, slice: t.slice, lane: t.lane, log: logFile, status: "running", startedAt: Date.now(), tools: 0, tokens: 0, turns: 0, attempt: 1,
    };
    let lastWrite = 0;
    const save = () => { try { upsertJob(dir, job); } catch { /* best effort */ } touch(); };
    const stallCfg = (stallConfig as any)(configOf(cwd));
    const stallAc = new AbortController();
    let stallKilled = "";
    const watchdog = setInterval(() => {
      if (job.status !== "running" || !job.pid) return;
      const s = (stallState as any)(job, Date.now(), stallCfg);
      const label = s.state === "ok" ? "" : s.label;
      if (label !== (job.stalled || "")) { job = { ...job, stalled: label }; save(); }
      if (s.state === "kill" && !stallKilled) {
        stallKilled = s.label;
        try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, JSON.stringify({ type: "relay_marker", text: `stalled: ${s.label}; worker cancelled, re-run it` }) + "\n"); } catch { /* ignore */ }
        stallAc.abort();
      }
    }, 30_000);
    (watchdog as any).unref?.();
    return {
      signal: (outer?: AbortSignal) => (outer ? (AbortSignal as any).any([outer, stallAc.signal]) : stallAc.signal),
      stalledReason: () => stallKilled,
      hooks(attempt: number, why?: string) {
        job = { ...job, status: "running", attempt, endedAt: undefined };
        if (attempt > 1) { try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, JSON.stringify({ type: "relay_marker", text: `attempt ${attempt}: previous output failed validation: ${String(why).slice(0, 160)}` }) + "\n"); } catch { /* ignore */ } }
        save();
        return {
          logFile,
          onSpawn: (pid: number) => { job = { ...job, pid }; save(); },
          onEvent: (ev: any) => { job = applyEvent(job, ev); if (Date.now() - lastWrite > 400) { lastWrite = Date.now(); save(); } },
        };
      },
      finish(status: string) { clearInterval(watchdog); job = { ...job, status, endedAt: Date.now(), stalled: "" }; save(); },
    };
  };

  const startUi = (ctx: any) => {
    uiCtx = ctx;
    if (!ctx.hasUI) return;
    // A new session starts clean: only a feature in this session's own cwd may be shown, never one from another worktree.
    try { view = (ownFeature as any)(ctx.cwd); } catch { view = undefined; }
    lastKey = "";
    refresh();
    if (!timer) { timer = setInterval(refresh, 1000); (timer as any).unref?.(); }
  };
  pi.on("session_start", async (_e: any, ctx: any) => { startUi(ctx); if (!orchTimer) { orchTimer = setInterval(orchTick, orchPollMs()); (orchTimer as any).unref?.(); } });
  pi.on("session_shutdown", async () => {
    if (timer) { clearInterval(timer); timer = undefined; }
    if (orchTimer) { clearInterval(orchTimer); orchTimer = undefined; }
    for (const b of batches.values()) b.ac.abort();
  });

  // ---- Orchestrator watchdog: a hung model call or an unconsumed worker result must never wedge the session ----
  const orch = { busy: false, lastProgress: Date.now(), toolsRunning: 0, wakeAt: 0, wakeWho: "", retries: 0, warned: false };
  let orchTimer: ReturnType<typeof setInterval> | undefined;
  const orchMark = () => { orch.lastProgress = Date.now(); };
  const orchStatus = (txt: string) => { try { uiCtx?.ui?.setStatus?.("relay-orch", txt || undefined); } catch { /* ignore */ } };
  const unstick = (reason: string, notify = true) => {
    if (!slug) return "No active Relay feature";
    const finished = orch.wakeWho;
    orch.retries++;
    orch.wakeAt = 0; orch.warned = false; orchMark();
    try { uiCtx?.abort?.(); } catch { /* ignore */ }
    orchStatus("");
    if (notify) uiCtx?.ui?.notify?.(`Relay watchdog: ${reason}; aborted the turn and re-injected the continue prompt (retry ${orch.retries})`, "warning");
    setTimeout(() => { try { pi.sendUserMessage(orchReinject(slug!, finished)); } catch { /* session gone */ } }, 1500);
    return `aborted the orchestrator turn (${reason}); re-injecting continue prompt`;
  };
  const orchTick = () => {
    if (!slug || !uiCtx) return;
    let busy = orch.busy;
    try { busy = !uiCtx.isIdle(); } catch { /* keep tracked value */ }
    const c = (orchConfig as any)(configOf(rootOf(uiCtx)));
    const d = (orchDecision as any)({ now: Date.now(), busy, lastProgress: orch.lastProgress, toolsRunning: orch.toolsRunning, wakeAt: orch.wakeAt, retries: orch.retries }, c);
    if (d.action === "warn") { if (!orch.warned) { orch.warned = true; orchStatus(`⚠ orchestrator stalled: ${d.reason}`); uiCtx.ui?.notify?.(`Relay: ${d.reason}. The watchdog will abort and re-inject soon; /relay-unstick does it now.`, "warning"); } }
    else if (d.action === "abort") unstick(d.reason);
    else if (d.action === "escalate") {
      orch.wakeAt = 0; orchMark();
      orchStatus("⚠ orchestrator hung; needs you");
      humanNotify(rootOf(uiCtx), "escalation", "Orchestrator hung", String(d.reason), slug);
      uiCtx.ui?.notify?.(`Relay: ${d.reason}; ${orch.retries} automatic retries did not help. Run /relay-unstick to retry once more, or check the model/provider and use --resume.`, "error");
      try { uiCtx.abort?.(); } catch { /* ignore */ }
    } else if (orch.warned && !orch.wakeAt) { orch.warned = false; orchStatus(""); }
  };
  // Deterministic snapshot of the run + the single recommended next action; injected on every wake-up and served by harness_state status.
  const situationFor = (cwd: string): any => {
    const { state } = S.loadState(stateFile(cwd), schema("state"));
    if (!state) return null;
    let plan: any = null;
    try { plan = readJson(path.join(cwd, featureDir(), "plan.json")); } catch { /* no plan yet */ }
    const nextPhase = S.PHASES[S.PHASES.indexOf(state.phase) + 1];
    let problems: string[] = [];
    if (nextPhase && nextPhase !== "done") {
      try {
        problems = phaseRequires(nextPhase, featureDir()).filter((f: string) => !fs.existsSync(path.join(cwd, f))).map((f: string) => `missing ${f}`);
        const cg = checkGate(cwd, state);
        problems.push(...(phaseProblems as any)({ lessons: (loadLessons as any)(cwd), phase: nextPhase, cwd, featureDir: featureDir(), state, schemas: gateSchemas(), threshold: satThreshold(cwd), requiredApprovals: (requiredApprovals as any)(configOf(cwd)), requiredChecks: cg.required, head: cg.head, docReview: DR.docReviewConfig(configOf(cwd), "spec").enabled, testability: configOf(cwd).testability !== false }), ...cg.extra);
        if (nextPhase === "implement" && cg.required.length && configOf(cwd).baseline !== false && !RG.loadBaselineChecks(path.join(cwd, featureDir()))) problems.push("no baseline recorded: run relay_checks baseline=true on the untouched base before the first slice (or set relay.config.json baseline=false)");
      } catch (e: any) { problems.push(`gate check failed: ${e.message}`); }
    }
    const jobs = reconcileJobs(readJobs(runtimeDir(cwd, slug!))) as any[];
    const bs = [...batches.entries()].map(([id, b]) => ({ id, desc: b.desc, startedAt: b.startedAt }));
    return (situation as any)({ state, plan, jobs, now: Date.now(), next: { phase: nextPhase, problems }, batches: bs, wake: orch.wakeAt ? orch.wakeWho || "a worker batch" : "", autonomy: autonomyLevel(configOf(cwd)), prsOpen: Object.keys(state.prs || {}).length > 0 });
  };
  pi.on("before_agent_start" as any, async (_e: any, ctx: any) => {
    if (IS_CHILD || !slug) return undefined;
    try {
      const s = situationFor(rootOf(ctx));
      if (s) return { message: { customType: "relay-situation", content: s.text, display: false } };
    } catch { /* never block a turn on the snapshot */ }
    return undefined;
  });
  for (const ev of ["turn_start", "message_start", "message_update", "turn_end"] as const) pi.on(ev as any, async () => { orchMark(); });
  pi.on("agent_start" as any, async () => { orch.busy = true; orchMark(); orch.wakeAt = 0; orch.warned = false; orchStatus(""); });
  pi.on("agent_end" as any, async () => { orch.busy = false; orchMark(); orch.retries = 0; orchStatus(""); });
  pi.on("tool_execution_start" as any, async () => { orch.toolsRunning++; orchMark(); });
  pi.on("tool_execution_end" as any, async () => { orch.toolsRunning = Math.max(0, orch.toolsRunning - 1); orchMark(); });
  // Test hook: simulate a model request that hangs (once) until the watchdog aborts the turn.
  let testHung = false;
  if (process.env.RELAY_TEST_HANG_AFTER_BATCH) {
    pi.on("before_provider_request" as any, async () => {
      if (testHung || !orch.wakeWho) return;
      testHung = true;
      const r0 = orch.retries;
      await new Promise<void>((res) => { const iv = setInterval(() => { if (orch.retries !== r0) { clearInterval(iv); res(); } }, 200); });
    });
  }
  const orchPollMs = () => Number(process.env.RELAY_ORCH_POLL_MS) || 15_000;
  pi.registerCommand("relay-unstick", {
    description: "Abort a stuck orchestrator turn and tell it to continue from the on-disk state",
    handler: async (_a: string, ctx: any) => { uiCtx = ctx; orch.retries = 0; ctx.ui.notify(unstick("requested by user", false), "info"); },
  });
  pi.registerCommand("relay-abort", {
    description: "Abort the current orchestrator turn without re-injecting anything",
    handler: async (_a: string, ctx: any) => { try { ctx.abort(); } catch { /* ignore */ } orch.wakeAt = 0; orchStatus(""); ctx.ui.notify("Orchestrator turn aborted. Say what to do next, or /relay-resume.", "info"); },
  });

  const otherFeatures = (ctx: any): any[] => {
    let roots: string[];
    try { roots = (listWorktrees(ctx.cwd) as any[]).map((w) => w.path); } catch { roots = [ctx.cwd]; }
    return (discoverFeatures(roots) as any[]).filter((f) => f.phase !== "done");
  };
  const openWatch = async (ctx: any, focus?: string) => {
    uiCtx = ctx;
    let t = target();
    // Explicit only: `/relay-watch <slug> [worker]` views another feature read-only; it never changes this session's feature or widgets.
    const [first, ...restArgs] = (focus || "").split(/\s+/).filter(Boolean);
    const other = first ? otherFeatures(ctx).find((f) => f.slug === first) : undefined;
    if (other) { t = { slug: other.slug, root: other.root }; focus = restArgs.join(" ") || undefined; }
    if (!t || !ctx.hasUI) {
      const others = ctx.hasUI ? otherFeatures(ctx) : [];
      ctx.ui?.notify?.(`No active Relay feature to watch${others.length ? `. Other unfinished features (use /relay-watch <slug>): ${others.map((f) => f.slug).join(", ")}` : ""}`, "info");
      return;
    }
    const dir = runtimeDir(t.root, t.slug);
    await ctx.ui.custom((tui: any, theme: any, _kb: any, done: (v: undefined) => void) => new WatchView(tui, theme, dir, done, focus), {
      overlay: true,
      overlayOptions: { width: "100%", maxHeight: "95%", anchor: "top-left", margin: 0 },
    });
  };
  pi.registerShortcut("alt+w", { description: "Relay: watch worker sessions (esc returns to the orchestrator)", handler: (ctx: any) => openWatch(ctx) });
  pi.registerCommand("relay-watch", {
    description: "Live read-only view of Relay worker sessions: /relay-watch [worker]",
    handler: async (args: string, ctx: any) => { await openWatch(ctx, args.trim() || undefined); },
  });

  pi.registerTool({
    name: "relay_jobs",
    label: "Relay jobs",
    description: "Inspect or cancel Relay workers. list: all worker sessions with status; tail: last lines of one worker's live output (id or label e.g. implementor:api); cancel: abort a background batch by id (see relay_subagent background).",
    promptSnippet: "Check progress of running Relay workers (use this to answer user questions mid-run)",
    parameters: Type.Object({
      action: StringEnum(["list", "tail", "cancel"] as const),
      id: Type.Optional(Type.String()),
      lines: Type.Optional(Type.Number()),
    }),
    async execute(_id: string, p: any, _s: any, _u: any, ctx: any) {
      if (!slug) return text("error: no active feature");
      const dir = runtimeDir(rootOf(ctx), slug);
      const jobs = reconcileJobs(readJobs(dir));
      if (p.action === "list") {
        const rows = jobs.map((j: any) => `${j.id}  ${j.label}  ${j.status}  phase=${j.phase}  ${Math.round(((j.endedAt || Date.now()) - j.startedAt) / 1000)}s  tools=${j.tools} tokens=${j.tokens}${j.status === "running" && j.last ? `  now: ${j.last}` : ""}`);
        const bs = [...batches.entries()].map(([id, b]) => `batch ${id}: ${b.desc} (running ${Math.round((Date.now() - b.startedAt) / 1000)}s)`);
        return text([...bs, ...rows].join("\n") || "no workers yet");
      }
      if (p.action === "tail") {
        const j = jobs.find((x: any) => x.id === p.id || x.label === p.id) || [...jobs].reverse().find((x: any) => x.status === "running");
        if (!j) return text("no matching worker");
        const ls = (readLogLines(j.log) as string[]).slice(-(p.lines || 30));
        return text(`${j.label} [${j.status}]\n${ls.join("\n") || "(no output yet)"}`);
      }
      const b = batches.get(String(p.id));
      if (!b) return text(`no running background batch ${p.id}`);
      b.ac.abort();
      return text(`cancelling batch ${p.id}; its completion message will report what finished`);
    },
  });

  const pauseRun = (ctx: any, reason = "paused by user") => {
    if (!slug) return "No active Relay feature to pause";
    pausedNow = true;
    const inFlight = [...batches.values()].map((b) => b.desc);
    const dir = runtimeDir(rootOf(ctx), slug);
    const running = (reconcileJobs(readJobs(dir)) as any[]).filter((j) => j.status === "running").map((j) => j.label);
    for (const b of batches.values()) b.ac.abort();
    const sf = stateFile(rootOf(ctx));
    withState(rootOf(ctx), (st: any) => { S.pauseState(st, { reason, inFlight: [...new Set([...inFlight, ...running])] }); return "paused"; });
    // foreground workers cannot be cancelled from a command; the pause takes effect before the next launch
    touch();
    return `Paused ${slug}. In flight: ${[...new Set([...inFlight, ...running])].join(", ") || "nothing"}. Background workers are being stopped; no new workers will start. Use /relay-resume to continue.`;
  };
  pi.registerCommand("relay-pause", {
    description: "Gracefully pause the Relay run: stop launching workers, cancel running background ones, record what was in flight",
    handler: async (args: string, ctx: any) => { ctx.ui.notify(pauseRun(ctx, args.trim() || "paused by user"), "info"); },
  });
  pi.registerCommand("relay-resume", {
    description: "Resume a paused Relay run (the orchestrator re-opens it, re-runs interrupted workers)",
    handler: async (_args: string, ctx: any) => {
      if (!slug) { ctx.ui.notify("No active Relay feature; start pi and say: relay --resume <slug>", "info"); return; }
      pausedNow = false;
      try { withState(rootOf(ctx), (st: any) => { delete st.paused; return "resumed"; }); } catch { /* state unreadable; open will repair */ }
      pi.sendUserMessage(`Resume the paused feature ${slug}: call harness_state open (slug ${slug}), read its report, re-run every interrupted step/slice, then continue the pipeline.`);
    },
  });
  pi.registerCommand("relay-init", {
    description: "Prepare this repo for Relay: scout it, draft AGENTS.md, configure checks and verifier tooling (asks before writing/installing). --refresh to redo.",
    handler: async (args: string, _ctx: any) => {
      const refresh = /--refresh/.test(args);
      pi.sendUserMessage(`Run the Relay init flow${refresh ? " in refresh mode" : ""} as described in skills/relay/references/init.md (relay_init tool). Do not start a feature.`);
    },
  });
  pi.registerCommand("relay-status", {
    description: "Show the active Relay feature state",
    handler: async (_args: string, ctx: any) => {
      if (!slug) { ctx.ui.notify("No active Relay feature", "info"); return; }
      const st = readJson(stateFile(rootOf(ctx)));
      const steps = Object.entries<any>(st.steps).map(([k, v]) => `${k}:${v.status}`).join(" ");
      ctx.ui.notify(`${st.slug} phase=${st.phase} ${steps}`, "info");
    },
  });
}

function safe(fn: () => string): string {
  try { return fn(); } catch { return ""; }
}

