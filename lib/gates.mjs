import fs from "node:fs";
import path from "node:path";
import { validate } from "./jsonschema.mjs";
import { checkPlan } from "./plan.mjs";
import { holdoutAuthoringProblems, holdoutResultProblems } from "./holdout.mjs";
import { lintSpec } from "./speclint.mjs";
import { thirdPartyProblems } from "./twins.mjs";
import { lessonWarnings } from "./speclessons.mjs";
import { researchProblems, reviewProblems } from "./fanout.mjs";
import { docReviewProblems } from "./docreview.mjs";
import { testabilityProblems, fixtureBlocked } from "./testability.mjs";

const PHASE_ORDER = ["baseline", "requirement", "research", "spec", "spec-approval", "design", "design-review", "design-approval", "implement", "verify", "review", "pr", "done"];
const idx = (p) => PHASE_ORDER.indexOf(p);
const readJson = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const nonEmpty = (f) => fs.existsSync(f) && fs.statSync(f).size >= 20;

const approved = (state, re) => Object.entries(state.approvals || {}).some(([k, v]) => re.test(k) && v === "approved");

/** Every scenario passes and every evidence path exists, is non-empty and is under evidence/. */
export function featureProblems(cwd, featureDir, features) {
  const out = [];
  for (const it of features.items) for (const sc of it.scenarios) {
    if (!sc.passes) { out.push(`scenario ${it.name}/${sc.name} does not pass`); continue; }
    const ev = sc.evidence || [];
    if (!ev.length) out.push(`scenario ${it.name}/${sc.name} passes but has no evidence`);
    for (const e of ev) {
      const abs = path.join(cwd, e);
      if (!e.startsWith(`${featureDir}/evidence/`) || !fs.existsSync(abs) || fs.statSync(abs).size < 20) out.push(`scenario ${it.name}/${sc.name}: evidence ${e} missing/empty/trivial (<20 bytes)`);
    }
  }
  return out;
}

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Softer audit of passing scenarios' evidence: it should mention the scenario (path or text) and not predate the newest code change. Returns warnings (caveats), never blockers. */
export function evidenceWarnings(cwd, featureDir, features, lastCodeChangeMs = 0) {
  const out = [];
  for (const it of features.items) for (const sc of it.scenarios) {
    if (!sc.passes) continue;
    const names = [norm(sc.name), norm(it.name)].filter(Boolean);
    let mentioned = false, newest = 0, any = false;
    for (const e of sc.evidence || []) {
      const abs = path.join(cwd, e);
      if (!fs.existsSync(abs)) continue;
      any = true;
      const st = fs.statSync(abs);
      newest = Math.max(newest, st.mtimeMs);
      const hay = norm(e) + (st.size < 1_000_000 && /\.(txt|log|json|md|html|xml|csv)$/i.test(e) ? norm(fs.readFileSync(abs, "utf8")) : "");
      if (names.some((n) => hay.includes(n))) mentioned = true;
      else if (!/\.(txt|log|json|md|html|xml|csv)$/i.test(e)) mentioned = true; // binary (screenshots): cannot inspect
    }
    if (!any) continue;
    if (!mentioned) out.push(`scenario ${it.name}/${sc.name}: evidence never mentions the scenario name (verify it supports the pass)`);
    if (lastCodeChangeMs && newest < lastCodeChangeMs) out.push(`scenario ${it.name}/${sc.name}: evidence is older than the last code change (stale)`);
  }
  return out;
}

/** Required computational checks (relay.config.json requiredChecks, e.g. lint, sast, test) must be configured and last ran green on the current HEAD. */
export function checkProblems(state, required = [], head = null) {
  const out = [];
  for (const n of required) {
    const r = state.checkResults?.[n];
    if (!state.checks?.[n]) out.push(`required check "${n}" is not configured (harness_state action=checks)`);
    else if (!r) out.push(`required check "${n}" has not been run via relay_checks`);
    else if (!r.ok) out.push(`required check "${n}" last run FAILED`);
    else if (head && r.head !== head) out.push(`required check "${n}" is stale (ran on ${String(r.head).slice(0, 8)}, HEAD is ${head.slice(0, 8)}); re-run relay_checks`);
  }
  return out;
}
/**
 * Content/state gates for entering `phase`, beyond artefact existence. Returns problem strings.
 * schemas = { features, plan, holdout?, holdoutResults? }. threshold = minimum holdout satisfaction (0..1, default 1 = all must pass).
 */
export function phaseProblems({ phase, cwd, featureDir, state, schemas, threshold = 1, requiredChecks = [], head = null, requiredApprovals = ["spec", "design"], lessons = [], docReview = false, testability = false }) {
  const at = idx(phase);
  const f = (n) => path.join(cwd, featureDir, n);
  const out = [];
  if (at >= idx("spec")) out.push(...researchProblems(cwd, featureDir));
  if (at >= idx("spec-approval")) {
    if (!nonEmpty(f("spec.md"))) out.push("spec.md is empty");
    try {
      const fe = readJson(f("features.json"));
      const errs = validate(schemas.features, fe);
      if (errs.length) out.push(`features.json invalid: ${errs.slice(0, 3).join("; ")}`);
      else out.push(...[...lintSpec(fe), ...(phase === "spec-approval" ? lessonWarnings(fe, lessons) : [])].map((w) => `spec-lint: ${w}`));
    } catch (e) { out.push(`features.json unreadable: ${e.message}`); }
    if (schemas.holdout) out.push(...holdoutAuthoringProblems(cwd, featureDir, schemas.holdout));
    out.push(...docReviewProblems(cwd, featureDir, "spec", docReview));
  }
  if (at >= idx("design-approval")) out.push(...docReviewProblems(cwd, featureDir, "design", docReview));
  if (at >= idx("design") && requiredApprovals.includes("spec") && !approved(state, /spec/i)) out.push("spec has not been approved (relay_approval 'spec' must be approved)");
  if (at >= idx("design-review")) {
    if (!nonEmpty(f("design.md"))) out.push("design.md is empty");
    else {
      const rd = (n) => { try { return fs.readFileSync(f(n), "utf8"); } catch { return ""; } };
      out.push(...thirdPartyProblems(rd("spec.md"), rd("features.json"), rd("design.md")));
      if (testability) { try { out.push(...testabilityProblems(rd("design.md"), JSON.parse(rd("features.json")))); } catch { /* features reported elsewhere */ } }
    }
    try {
      const pl = readJson(f("plan.json"));
      const errs = validate(schemas.plan, pl);
      out.push(...(errs.length ? errs.slice(0, 3) : checkPlan(pl)).map((e) => `plan.json: ${e}`));
    } catch (e) { out.push(`plan.json unreadable: ${e.message}`); }
  }
  if (at >= idx("done") && requiredApprovals.includes("pr") && !approved(state, /^pr/i)) out.push("pr has not been approved (relay_approval \"pr\" must be approved at autonomy=supervised)");
  if (at >= idx("implement") && requiredApprovals.includes("design") && !approved(state, /design/i)) out.push("design has not been approved (relay_approval 'design' must be approved)");
  if (at >= idx("verify")) {
    try {
      const pl = readJson(f("plan.json"));
      const open = pl.slices.filter((s) => state.slices?.[s.id]?.status !== "merged").map((s) => s.id);
      if (open.length) out.push(`slices not merged: ${open.join(", ")} (record with harness_state slice status=merged)`);
    } catch { /* reported above */ }
    const running = Object.entries(state.steps || {}).filter(([, s]) => s.status === "running").map(([k]) => k);
    if (running.length) out.push(`steps still running: ${running.join(", ")}`);
  }
  if (at >= idx("review")) {
    out.push(...checkProblems(state, requiredChecks, head));
    let reports = [];
    try { reports = fs.readdirSync(f("reports")).filter((n) => /^verify-.*\.json$/.test(n)); } catch { /* none */ }
    if (!reports.length) out.push("no reports/verify-<n>.json from the verifier");
    else {
      try {
        const sorted = reports.sort((a, b) => (parseInt(a.match(/\d+/)?.[0] ?? "0", 10) - parseInt(b.match(/\d+/)?.[0] ?? "0", 10)) || a.localeCompare(b));
        const fb = fixtureBlocked(sorted.map((n) => readJson(f(`reports/${n}`))));
        if (fb.length) out.push(`scenarios fixture-blocked in the latest verifier report: ${fb.join(", ")} (add the missing fixture/control via an implementor slice, then re-verify; fixture work is not a verify round)`);
      } catch { /* schema problems reported by relay_checks/other gates */ }
    }
    try { out.push(...featureProblems(cwd, featureDir, readJson(f("features.json")))); } catch { /* reported above */ }
    if (schemas.holdoutResults) out.push(...holdoutResultProblems(cwd, featureDir, schemas, threshold).problems);
  }
  if (at >= idx("pr")) {
    if (!nonEmpty(f("reports/review.md"))) out.push("reports/review.md is missing/empty");
    out.push(...reviewProblems(cwd, featureDir));
  }
  if (phase === "done") {
    const pr = fs.existsSync(f("pr.md")) ? fs.readFileSync(f("pr.md"), "utf8") : "";
    for (const h of ["Summary", "Traceability", "Verification", "Review", "Caveats", "gh pr create"]) if (!pr.includes(h)) out.push(`pr.md lacks "${h}" (generate it with harness_state action=pr_draft)`);
  }
  return out;
}

/** pr_draft summary/caveat lines that state a measured tally (e.g. "16/16 checks passed", "all 36 tests pass") must cite an evidence file (a backticked path containing "/" or ".log"/".json"/".png"). Returns offending lines. */
export function uncitedClaims(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const claim = /\b\d+\s*(?:\/|of)\s*\d+\b|\b\d+\s+(?:tests?|checks?|scenarios?|assertions?)\s+(?:pass|passed|passing|green)\b|\ball\s+\d+\s+\w+\s+pass/i.test(line);
    const cited = /`[^`]*(?:\/|\.log|\.json|\.png|\.md)[^`]*`/.test(line);
    if (claim && !cited) out.push(line.trim());
  }
  return out;
}

const cell = (s) => String(s).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

/** Deterministic pr.md; the orchestrator supplies only summary and caveats. */
export function renderPr({ slug, title, summary, caveats = [], features, featureDir, branch, base, checks = [], commits = [], diffStat = "", reviewExcerpt = "", verifyReports = [], satisfaction = null, baselineNote = "" }) {
  const rows = [];
  for (const it of features.items) for (const sc of it.scenarios) {
    rows.push(`| ${cell(it.title)} | ${cell(sc.name)} | ${sc.passes ? "pass" : "FAIL"} | ${(sc.evidence || []).map((e) => `\`${e}\``).join(", ") || "-"} |`);
  }
  const body = [
    `# ${title}`,
    `## Summary\n${summary}`,
    `## Traceability (spec item -> scenario -> evidence)\n| Spec item | Scenario | Result | Evidence |\n|---|---|---|---|\n${rows.join("\n")}`,
    `## Verification\n${baselineNote ? baselineNote + "\n" : ""}${checks.length ? checks.map((c) => `- ${c}`).join("\n") : "- (no relay_checks logs found)"}\n${verifyReports.map((r) => `- verifier report: \`${r}\``).join("\n")}\n${satisfaction ? `- holdout satisfaction: ${satisfaction.passed}/${satisfaction.total} (${(satisfaction.score * 100).toFixed(0)}%; hidden scenarios, not committed; the per-scenario \`passes\` gate above stays authoritative)${satisfaction.failing.length ? `; failing: ${satisfaction.failing.join(", ")}` : ""}\n` : ""}- artefacts: \`${featureDir}/\` (spec.md, design.md, plan.json, features.json)`,
    `## Review\n${reviewExcerpt || "See reports/review.md"}\n\nFull review: \`${featureDir}/reports/review.md\``,
    `## Caveats\n${caveats.length ? caveats.map((c) => `- ${c}`).join("\n") : "- none reported"}`,
    `## Commits\n${commits.map((c) => `- ${c}`).join("\n")}\n\n\`\`\`\n${diffStat}\n\`\`\``,
    `## Create the PR manually (if relay_pr is disabled or fails)\nPush branch \`${branch}\` (never force) and open a PR against \`${base}\` using this repository's hosting tooling, with \`${featureDir}/pr.md\` as the description; then record the URL with harness_state action=pr_record.`,
  ];
  return body.join("\n\n") + "\n";
}
