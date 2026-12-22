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
import { renderPr, uncitedClaims, evidenceWarnings } from "./gates.mjs";
import { holdoutResultProblems } from "./holdout.mjs";
import { loadLessons, recordLessons, resolveLesson } from "./speclessons.mjs";
import { noProgress } from "./caps.mjs";
import { lessonsFor, addLesson } from "./lessons.mjs";
import { addExtension } from "./ownership.mjs";
import { reconcile } from "./repair.mjs";
import * as DR from "./docreview.mjs";
import * as PR from "./prs.mjs";
import { addWaiver, reviewLenses, mergeResearch, consolidateReview, reviewRerun, reviewChangedFiles, openBlocking, resolveFindings } from "./fanout.mjs";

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
      lessons: loadLessons(rootDir()), docReview: DR.docReviewConfig(cfg, "spec").enabled, testability: cfg.testability !== false,
    });
  };
  const defaultBranch = (r) => {
    try { return git(r, "symbolic-ref", "--short", "refs/remotes/origin/HEAD"); } catch { /* no remote */ }
    try { const top = git(r, "worktree", "list", "--porcelain").split("\n").find((l) => l.startsWith("branch ")); if (top) return top.replace("branch refs/heads/", "").trim(); } catch { /* none */ }
    return "main";
  };

  function snapshot() {
    const st = readJson(stateFile());
    let plan = null; try { plan = readJson(path.join(rootDir(), fdir(), "plan.json")); } catch { /* no plan yet */ }
    return situation({ state: st, plan, autonomy: autonomyLevel(loadConfig(rootDir())) , prsOpen: Object.keys(st.prs || {}).length > 0 });
  }

  const harnessState = async (p) => {
    const a = p.action;
    if (a === "init") {
      if (!p.requirement && p.text) p.requirement = p.text;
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
    const cfg = loadConfig(rootDir());
    const fd = fdir(), r0 = rootDir();
    if (a === "repair") {
      const done = withState((st) => reconcile(st, r0, fd, (c) => { try { git(r0, "merge-base", "--is-ancestor", c, "HEAD"); return true; } catch { return false; } }));
      return done.length ? `repaired:\n- ${done.join("\n- ")}` : "nothing to repair (no interrupted step/slice has completed outputs)";
    }
    if (a === "merge_research") { const r = mergeResearch(r0, fd, p.text || ""); return r.ok ? `research.md merged from topics: ${r.topics.join(", ")}` : `error: ${r.error}`; }
    if (a === "review_lenses") {
      const st0 = readJson(stateFile());
      return JSON.stringify({ lenses: reviewLenses(cfg, reviewChangedFiles(r0, st0.worktree?.base, defaultBranch(r0))), maxRounds: capsOf(cfg).review });
    }
    if (a === "consolidate_review") {
      const want = p.text ? String(p.text).split(",").map((s) => s.trim()).filter(Boolean) : null;
      const caps = capsOf(cfg);
      const gate = withState((st) => reviewRerun(st, want, caps.review));
      if (!gate.ok) return `error: ${gate.error}`;
      const r = consolidateReview(r0, fd, schema("review-lens"), want);
      if (!r.ok) { if (gate.round) withState((st) => { st.counters["review-rounds"].count -= 1; }); return `error: ${r.error}`; }
      const np = noProgress(r0, fd, "review", openBlocking(r0, fd).map((f) => f.citation), caps.noProgress);
      const rr = withState((st) => st.counters["review-rounds"]);
      return JSON.stringify({ ...r, consolidation: r.round, reReviewRounds: `${rr?.count ?? 0}/${rr?.cap ?? caps.review}`, ...(np.stalled ? { escalate: np.message } : {}) });
    }
    if (a === "verify_fix") {
      if (!p.text) return JSON.stringify({ openBlocking: openBlocking(r0, fd), next: "delegate a relay-reviewer to verify ONLY these findings against the fix commits; then call verify_fix with text=JSON [{citation, commit}] for each confirmed fix, then consolidate_review (no lenses)" });
      let items; try { items = JSON.parse(p.text); } catch { return "error: text must be JSON [{citation, commit}]"; }
      const r = resolveFindings(r0, fd, Array.isArray(items) ? items : []);
      if (!r.ok) return `error: ${r.error}`;
      const c = consolidateReview(r0, fd, schema("review-lens"), null, { free: true });
      return c.ok ? JSON.stringify({ resolved: r.resolved, ...c }) : `resolved recorded; consolidate failed: ${c.error}`;
    }
    if (a === "extend_ownership") {
      let x; try { x = JSON.parse(p.text || ""); } catch { return "error: text must be JSON {slice, globs:[...], reason}"; }
      const r = addExtension(r0, fd, x.slice, x.globs, x.reason);
      return r.ok ? `ownership of ${x.slice} extended: ${r.globs.join(", ")} (recorded in decisions.md)` : `error: ${r.error}`;
    }
    if (a === "waive_review") {
      // the only sanctioned way to accept a blocking finding: explicit human confirmation, shown in review.md as WAIVED
      const cit = String(p.text || ""), why = String(p.message || "");
      if (!cit || !why) return "error: text=<path:line citation> and message=<reason> required";
      let who = "confirmed by the user";
      if (ask) {
        const ok = await ask("Waive review finding?", `${cit}\n\nReason: ${why}\n\nThe finding stays in review.md marked WAIVED and is listed as a caveat.`);
        if (ok === null || ok === undefined) return "error: the user did not answer; ask them in chat";
        if (!ok) return "waiver declined by the user (nothing recorded)";
      } else if (p.decision === "approved") who = "orchestrator-reported user confirmation; unverified on this host";
      else if (p.decision === "rejected") return "waiver declined by the user (nothing recorded)";
      else return "error: no interactive channel here. Show the finding and reason to the user with your ask tool, then call waive_review again with decision=\"approved\" or \"rejected\".";
      const w = addWaiver(r0, fd, cit, `${why} (${who})`);
      return w.ok ? `waiver recorded for ${w.key} (reason: ${why}; ${who}); now run consolidate_review (no lenses argument) to apply it` : `error: ${w.error}`;
    }
    if (a === "unlock") return "no lock to release on this host (state is guarded by atomic writes, not a session lock)";
    if (a === "lessons_for") {
      const lf = path.join(r0, ".ai", "lessons.md");
      return JSON.stringify(fs.existsSync(lf) ? lessonsFor(fs.readFileSync(lf, "utf8"), p.role || p.agent) : [], null, 2);
    }
    if (a === "lesson_add") {
      const st = readJson(stateFile());
      const cn = st.counters?.[`failure:${p.signature}`];
      if (!p.signature || !cn || cn.count < 2) return "refused: lessons need the same failure twice (counter failure:<signature> >= 2)";
      const lf = path.join(r0, ".ai", "lessons.md");
      const cur = fs.existsSync(lf) ? fs.readFileSync(lf, "utf8") : fs.readFileSync(path.join(RELAY_HOME, "templates", "lessons.md"), "utf8");
      S.writeFileAtomic(lf, addLesson(cur, { date: new Date().toISOString().slice(0, 10), role: p.role || p.agent, symptom: p.symptom, rule: p.rule }));
      return "lesson recorded";
    }    if (a === "lesson_resolve") { const r = resolveLesson(r0, p.name || p.text, p.commit); return r.ok ? `lesson ${r.id} retired` : `error: ${r.error}`; }
    if (a.startsWith("docreview_")) {
      const doc = String(p.name || "");
      if (!DR.DOCS.includes(doc)) return "error: name must be spec or design";
      const dcfg = DR.docReviewConfig(cfg, doc);
      if (a === "docreview_lenses") return JSON.stringify({ doc, enabled: dcfg.enabled, lanes: dcfg.lenses.map((l) => `${doc}-${l}`), maxRounds: dcfg.maxRounds, documents: DR.docFiles(doc).map((n) => `${fd}/${n}`) });
      if (a === "docreview_consolidate") {
        const gate = withState((st) => DR.docReviewRound(st, doc, dcfg.maxRounds));
        if (!gate.ok) return `error: ${gate.error}`;
        const r = DR.consolidateDocReview(r0, fd, doc, schema("docreview-lens"), { lenses: dcfg.lenses, round: gate.round, config: dcfg });
        if (!r.ok) withState((st) => { st.counters[`docreview-${doc}`].count -= 1; });
        let np = { stalled: false };
        if (r.ok) { try { const cj = readJson(path.join(r0, fd, "reports", `docreview-${doc}-consolidated.json`)); np = noProgress(r0, fd, `docreview-${doc}`, (cj.findings || []).filter((f) => (f.severity === "blocker" || f.severity === "major") && !f.settled).map((f) => f.key), capsOf(cfg).noProgress); } catch { /* best effort */ } }
        return r.ok ? JSON.stringify({ ...r, ...(np.stalled ? { escalate: np.message } : {}) }) : `error: ${r.error}`;
      }
      if (a === "docreview_resolve") {
        let ds; try { ds = JSON.parse(p.text || ""); } catch (e) { return `error: text must be a JSON array of decisions: ${e.message}`; }
        const r = DR.resolveDocReview(r0, fd, doc, ds);
        return r.ok ? JSON.stringify(r) : `error: ${r.error}`;
      }
      if (p.status === "skip" && dcfg.enabled && cfg.docReview?.allowSkip !== true) return `error: skipping the ${doc} document review is not allowed on size alone. Run docreview_lenses/docreview_consolidate, or set docReview.allowSkip=true / docReview.enabled=false if the human decided to skip.`;
      const r = DR.closeDocReview(r0, fd, doc, p.status || "", p.text || "");
      return r.ok ? `${doc} review ${r.status}` : `error: ${r.error}`;
    }
    if (a === "pr_draft") return prDraft(p);
    return withState((st) => {
      switch (a) {
        case "set_phase": {
          if (!S.PHASES.includes(p.phase)) throw new Error(`unknown phase ${p.phase}`);
          if (p.phase === "done") throw new Error("use action=finalize to finish the run");
          const miss = phaseRequires(p.phase, fdir()).filter((f) => !fs.existsSync(path.join(rootDir(), f)));
          if (miss.length) throw new Error(`cannot enter ${p.phase}: missing ${miss.join(", ")}. Re-run the producing worker.`);
          try { recordLessons(rootDir(), readJson(path.join(rootDir(), fdir(), "holdout", "results.json"))); } catch { /* no results yet */ }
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
        case "artifact": {
          let rel = p.path;
          if (typeof p.text === "string") {
            const base = path.basename(String(rel || ""));
            if (!["requirement.md", "decisions.md", "lessons.md"].includes(base)) throw new Error("artifact text may only write requirement.md, decisions.md or lessons.md (worker artefacts come from workers)");
            rel = `${fdir()}/${base}`;
            fs.mkdirSync(path.join(rootDir(), fdir()), { recursive: true });
            fs.writeFileSync(path.join(rootDir(), rel), p.text);
          }
          st.artifacts[p.name || path.basename(rel)] = { path: String(rel).split(path.sep).join("/"), sha256: S.sha256File(path.join(rootDir(), rel)) };
          return `artifact ${p.name || path.basename(rel)} recorded`;
        }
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

  const prDraft = (p) => {
    const r0 = rootDir(), fd = fdir(), cfg = loadConfig(r0), st = readJson(stateFile());
    if (!p.text) throw new Error("text (PR summary) required; caveats go in 'symptom', one per line");
    const probs = phaseProblems({ phase: "pr", cwd: r0, featureDir: fd, state: st, schemas: gateSchemas(), threshold: typeof cfg.satisfactionThreshold === "number" ? cfg.satisfactionThreshold : 1, requiredApprovals: requiredApprovals(cfg), requiredChecks: Array.isArray(cfg.requiredChecks) ? cfg.requiredChecks : ["test"], head: null });
    if (probs.length) throw new Error(`cannot draft PR:\n- ${probs.join("\n- ")}`);
    const fe = readJson(path.join(r0, fd, "features.json"));
    let caveat = String(p.symptom || "");
    try {
      const ct = Number(git(r0, "log", "-1", "--format=%ct", "--", ".", `:(exclude)${fd}`)) * 1000 || 0;
      const w = evidenceWarnings(r0, fd, fe, ct);
      if (w.length) caveat = `${caveat}\nEvidence audit: ${w.join("; ")}`.trim();
    } catch { /* best effort audit */ }
    const unc = uncitedClaims(`${p.text}\n${caveat}`);
    if (unc.length) throw new Error(`cannot draft PR: these lines state measured results without citing an evidence file (add the backticked path, e.g. \`${fd}/evidence/<file>\`, or drop the number):\n- ${unc.join("\n- ")}`);
    const ev = path.join(r0, fd, "evidence");
    const checks = (fs.existsSync(ev) ? fs.readdirSync(ev).filter((n) => /^checks-.*\.log$/.test(n)).sort() : []).map((n) => `\`${fd}/evidence/${n}\`: ${/^# RESULT: (PASS|FAIL)/m.exec(fs.readFileSync(path.join(ev, n), "utf8"))?.[1] ?? "?"}`);
    const base = st.worktree?.base && st.worktree.base !== "HEAD" ? st.worktree.base : defaultBranch(r0);
    const branch = st.worktree?.branch || git(r0, "rev-parse", "--abbrev-ref", "HEAD");
    let commits = [], diffStat = "";
    try { commits = git(r0, "log", "--oneline", `${base}..HEAD`).split("\n").filter(Boolean); diffStat = git(r0, "diff", "--stat", `${base}...HEAD`); } catch { /* base unknown */ }
    const rv = fs.readFileSync(path.join(r0, fd, "reports", "review.md"), "utf8");
    const reports = fs.readdirSync(path.join(r0, fd, "reports")).filter((n) => /^verify-.*\.json$/.test(n)).map((n) => `${fd}/reports/${n}`);
    let sat = null; try { sat = holdoutResultProblems(r0, fd, gateSchemas(), 0).sat; } catch { /* no holdouts */ }
    const md = renderPr({ satisfaction: sat, slug: self.slug, title: p.name || self.slug, summary: p.text, caveats: caveat ? caveat.split("\n").filter(Boolean) : [], features: fe, featureDir: fd, branch, base, checks, commits, diffStat, reviewExcerpt: rv.slice(0, 1500), verifyReports: reports, baselineNote: RG.baselineNote(RG.loadBaselineChecks(path.join(r0, fd))) });
    S.writeFileAtomic(path.join(r0, fd, "pr.md"), md);
    return `pr.md written (${md.length} chars). Next: harness_state action=finalize`;
  };

  /** Push relay/<slug> and open the PR. Confirmation: `ask` if the host has one, else the recorded approval "pr" (relay_approval after asking the user). */
  const relayPr = async (p) => {
    if (!self.slug) return "error: no active feature";
    try {
      const r0 = rootDir(), fd = fdir(), st = readJson(stateFile());
      if (st.phase !== "done") return `error: relay_pr runs after finalize (phase is ${st.phase})`;
      const cfg = PR.prConfig(loadConfig(r0));
      if (!cfg.auto) return "PR creation is disabled (relay.config.json pr.auto=false). Use pr.md to open the PR manually.";
      const targets = PR.prTargets(st, path.join(r0, fd), null);
      if (!targets.length) return "nothing to open: no worktree recorded";
      const plan = PR.planPrs({ targets, slug: self.slug, existing: st.prs || {} });
      const summary = PR.renderPlan(plan);
      if (p.action !== "open") return summary;
      if (ask) {
        if (!(await ask("Push branches and open PRs?", `${summary}\n\nOnly relay/${self.slug} is pushed (no force).`))) return "declined by the user; nothing pushed. PR text left in pr.md";
      } else if (st.approvals?.pr !== "approved") {
        return `error: not confirmed. Show the user this plan, ask whether to push relay/${self.slug} and open the PR, then call relay_approval name=pr decision=approved (or rejected). Plan:\n${summary}`;
      }
      const title = (fs.readFileSync(path.join(r0, fd, "pr.md"), "utf8").match(/^# (.+)$/m)?.[1] ?? self.slug).replace(/\s*\(.*\)$/, "");
      const res = PR.openPrs({ targets, slug: self.slug, title, existing: st.prs || {}, draft: cfg.draft, command: cfg.command, bases: cfg.bases });
      withState((s) => { s.prs = s.prs || {}; for (const r of res) if (r.url) s.prs[r.name || "_"] = { url: r.url, branch: r.branch, at: new Date().toISOString() }; });
      const c = commitArtefacts(r0, fd, `relay: ${self.slug} record PR URLs`);
      return `${res.map((r) => `- ${r.name || "repo"}: ${r.status}${r.url ? " " + r.url : ""}${r.error ? " (" + r.error + ")" : ""}`).join("\n")}\nPR URLs recorded in state.prs${c.ok ? "" : " (artefact commit failed: " + c.error + ")"}. If it failed, pr.md is kept: discover another way to open it, then harness_state action=pr_record.`;
    } catch (e) { return `error: ${e.message}`; }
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

  const setPasses = async (p = {}) => {
    if (!self.slug) return "error: no active feature";
    const file = path.join(rootDir(), fdir(), "features.json");
    const data = readJson(file);
    const item = data.items.find((i) => i.name === p.item);
    const sc = item?.scenarios.find((s) => s.name === p.scenario);
    if (!sc) return `error: unknown item/scenario ${p.item}/${p.scenario}`;
    const evidence = p.evidence || [];
    if (p.passes) {
      const evDir = `${fdir()}/evidence/`;
      const bad = evidence.filter((e) => { const rel = String(e).replace(/\\/g, "/"); const abs = path.join(rootDir(), rel); return !rel.startsWith(evDir) || !fs.existsSync(abs) || fs.statSync(abs).size === 0; });
      if (!evidence.length || bad.length) return `refused: passes=true needs existing non-empty files under ${evDir}. ${bad.length ? `Bad: ${bad.join(", ")}` : "No evidence given."}`;
    }
    sc.passes = !!p.passes; sc.evidence = evidence;
    item.passes = item.scenarios.every((s) => s.passes);
    const errs = validate(schema("features"), data);
    if (errs.length) return `refused: features.json would be invalid: ${errs.join("; ")}`;
    S.writeFileAtomic(file, JSON.stringify(data, null, 2) + "\n");
    return `${p.item}/${p.scenario} passes=${sc.passes}; item passes=${item.passes}`;
  };
  const subagent = async (p) => {
    if (!runner) return "error: no runner configured on this host";
    if (!self.slug) return "error: no active feature";
    const st = readJson(stateFile());
    const bp = budgetProblem(st, withExtra(loadConfig(rootDir()).budget || {}, extraCalls(path.join(rootDir(), fdir()))), (p.tasks || [1]).length);
    if (bp) return `error: ${bp}`;
    const res = await runner.run({ root: rootDir(), slug: self.slug, featureDir: fdir(), config: loadConfig(rootDir()), params: p, git });
    withState((s) => { for (const r of res.results || []) addUsage(s, r.agent, { tokens: r.tokens || 0, turns: r.turns || 0 }); for (const m of res.merged || []) s.slices[m.slice] = { status: "merged", commit: m.commit }; });
    return res.text;
  };

  return { self, setPasses, relayPr, harnessState: harnessStateTop, relayApproval, relayChecks, secretScan, postcheck, subagent, snapshot, validate };
}
