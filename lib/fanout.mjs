import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { validate } from "./jsonschema.mjs";
import { docLaneProblem } from "./docreview.mjs";

/** Shared fan-out/merge mechanism for read-only lanes: researcher topics and reviewer lenses. */
export const LANE_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const DEFAULT_LENSES = ["correctness", "security", "tests", "performance"];
export const CITATION_RE = /^[^\s:][^\s]*:\d+(-\d+)?$/;
const BLOCKING = new Set(["blocker", "major"]);
const RANK = { blocker: 3, major: 2, minor: 1 };

export const LENS_CHECKLISTS = {
  correctness: "logic errors, edge cases, error handling, spec conformance (anything unimplemented or extra), contract adherence, code quality and maintainability",
  security: "injection, authn/authz, secrets, unsafe deserialisation or file/path handling, dependency risk, input validation, data exposure",
  tests: "meaningful assertions, coverage of new behaviour and error paths, weakened/deleted tests, flaky patterns, test isolation",
  performance: "algorithmic complexity, N+1 queries, unbounded memory/IO, blocking calls on hot paths, missing pagination or caching where the spec needs it",
  accessibility: "semantic markup, keyboard navigation, focus management, labels/ARIA, contrast, screen-reader behaviour (UI diffs only)",
  "api-contract": "endpoint paths/verbs, status codes, request/response shapes, backwards compatibility, error format, documentation of changed endpoints",
};

export const researchPath = (fd, lane) => (lane ? `${fd}/research-${lane}.md` : `${fd}/research.md`);
export const reviewPath = (fd, lane) => (lane ? `${fd}/reports/review-${lane}.json` : `${fd}/reports/review.md`);

/** Returns an error string for an invalid or duplicated lane set in one parallel call, else null. */
export function laneProblem(tasks) {
  for (const agent of ["relay-researcher", "relay-reviewer"]) {
    const ts = tasks.filter((t) => t.agent === agent);
    if (ts.length > 1 && ts.some((t) => !t.lane)) return `${agent}: every task needs a lane when fanning out`;
    const lanes = ts.map((t) => t.lane).filter(Boolean);
    if (new Set(lanes).size !== lanes.length) return `${agent}: duplicate lanes`;
    for (const l of lanes) if (!LANE_RE.test(l) || l === "consolidated") return `${agent}: invalid lane "${l}" (kebab-case, not "consolidated")`;
  }
  for (const t of tasks) if (t.lane && !["relay-researcher", "relay-reviewer", "relay-doc-reviewer"].includes(t.agent)) return `lane is only for relay-researcher / relay-reviewer / relay-doc-reviewer`;
  const dl = docLaneProblem(tasks);
  if (dl) return dl;
  if (tasks.some((t) => t.agent === "relay-doc-reviewer" && !t.lane)) return "relay-doc-reviewer: lane is required (<doc>-<lens>)";
  return null;
}

/** Lens set: relay.config.json `reviewLenses` (default four), plus accessibility for UI diffs and api-contract for endpoint changes. */
export function reviewLenses(config, changedFiles = []) {
  const base = Array.isArray(config?.reviewLenses) && config.reviewLenses.length ? config.reviewLenses.filter((l) => LANE_RE.test(l)) : DEFAULT_LENSES;
  const out = [...base];
  const files = changedFiles.filter((f) => !f.startsWith(".ai/"));
  if (!out.includes("accessibility") && files.some((f) => /\.(tsx|jsx|vue|svelte|html?|css|scss)$/i.test(f))) out.push("accessibility");
  if (!out.includes("api-contract") && files.some((f) => /(^|\/)(routes?|controllers?|api|endpoints?|openapi[^/]*|swagger[^/]*)(\/|\.|$)/i.test(f))) out.push("api-contract");
  return out;
}

const listLane = (dir, re) => { try { return fs.readdirSync(dir).filter((n) => re.test(n)).sort(); } catch { return []; } };
const hasCitation = (s) => /[\w./\\-]+\.\w+:\d+/.test(s);

/** Deterministic merge of research-<topic>.md into research.md; `conflicts` (orchestrator text) is mandatory when >1 topic. */
export function mergeResearch(cwd, fd, conflicts = "") {
  const dir = path.join(cwd, fd);
  const files = listLane(dir, /^research-[a-z0-9-]+\.md$/);
  if (!files.length) return { ok: false, error: "no research-<topic>.md files to merge" };
  if (files.length > 1 && !conflicts.trim()) return { ok: false, error: "conflicts/gaps text required: list conflicts between topics and gaps (write 'none found' only if you checked)" };
  const parts = [], bad = [];
  for (const n of files) {
    const body = fs.readFileSync(path.join(dir, n), "utf8").trim();
    const topic = n.replace(/^research-|\.md$/g, "");
    if (!body) bad.push(`${n} is empty`);
    else if (!hasCitation(body)) bad.push(`${n} has no file:line citations`);
    parts.push(`## Topic: ${topic}\n\n${body.replace(/^#\s.*\n+/, "")}`);
  }
  if (bad.length) return { ok: false, error: bad.join("; ") };
  const md = `# Research (merged from ${files.length} topic${files.length > 1 ? "s" : ""})\n\n${parts.join("\n\n")}\n\n## Conflicts and gaps (orchestrator)\n\n${conflicts.trim() || "Single topic; see its Gaps section."}\n`;
  fs.writeFileSync(path.join(dir, "research.md"), md);
  return { ok: true, topics: files.map((n) => n.replace(/^research-|\.md$/g, "")) };
}

/** Research gate: fan-out topic files must be cited and merged into research.md. */
export function researchProblems(cwd, fd) {
  const dir = path.join(cwd, fd);
  const files = listLane(dir, /^research-[a-z0-9-]+\.md$/);
  if (!files.length) return [];
  const out = [];
  let merged = "";
  try { merged = fs.readFileSync(path.join(dir, "research.md"), "utf8"); } catch { /* reported by caller */ }
  for (const n of files) {
    const topic = n.replace(/^research-|\.md$/g, "");
    if (!hasCitation(fs.readFileSync(path.join(dir, n), "utf8"))) out.push(`${n} has no file:line citations`);
    if (!merged.includes(`## Topic: ${topic}`)) out.push(`research.md does not include topic "${topic}" (run harness_state action=merge_research)`);
  }
  if (files.length > 1 && !/## Conflicts and gaps/.test(merged)) out.push("research.md lacks a 'Conflicts and gaps' section");
  return out;
}

const parseCitation = (c) => {
  if (typeof c !== "string" || !CITATION_RE.test(c.trim())) return null;
  const m = /^(.*):(\d+)(?:-(\d+))?$/.exec(c.trim());
  return { file: m[1].replace(/\\/g, "/"), line: Number(m[2]) };
};

/**
 * Consolidate reports/review-<lens>.json: drop findings without a valid file:line citation, de-duplicate by
 * file:line (keeping highest severity, all lenses and titles), write reports/review.md and review-consolidated.json.
 */
/** Human-approved waivers (written only by harness_state waive_review after a confirm dialog): { "<file>:<line>": reason }. */
export function readWaivers(cwd, fd) {
  try { const w = JSON.parse(fs.readFileSync(path.join(cwd, fd, "reports", "waivers-review.json"), "utf8")); return w && typeof w === "object" && !Array.isArray(w) ? w : {}; } catch { return {}; }
}

export function addWaiver(cwd, fd, citation, reason) {
  const c = parseCitation(citation);
  if (!c) return { ok: false, error: "citation must be file:line" };
  if (!String(reason || "").trim()) return { ok: false, error: "a reason is required" };
  const w = readWaivers(cwd, fd);
  w[`${c.file}:${c.line}`] = String(reason).trim();
  fs.writeFileSync(path.join(cwd, fd, "reports", "waivers-review.json"), JSON.stringify(w, null, 2));
  return { ok: true, key: `${c.file}:${c.line}` };
}

/** Rounds of consolidation after which new major findings stop blocking (they become follow-ups; blockers always block). */
export const FOLLOWUP_AFTER_ROUND = 2;

export function readReviewHistory(cwd, fd) {
  try { const h = JSON.parse(fs.readFileSync(path.join(cwd, fd, "reports", "history-review.json"), "utf8")); return { rounds: h.rounds || 0, seen: h.seen || {} }; } catch { return { rounds: 0, seen: {} }; }
}

function writeReviewHistory(cwd, fd, hist, findings) {
  const seen = { ...hist.seen };
  for (const f of findings) { const c = parseCitation(f.citation); if (c) seen[`${c.file}:${c.line}`] = { severity: f.severity, title: [...new Set(f.titles)].join(" / "), round: hist.rounds + 1 }; }
  fs.writeFileSync(path.join(cwd, fd, "reports", "history-review.json"), JSON.stringify({ rounds: hist.rounds + 1, seen }, null, 2));
}

/** Brief text for re-review lenses: prior findings so they verify fixes/regressions instead of re-discovering. */
export function priorReviewBrief(cwd, fd) {
  const h = readReviewHistory(cwd, fd);
  const items = Object.entries(h.seen);
  if (!items.length) return "";
  return `\n\nPRIOR REVIEW (round ${h.rounds}); the implementor has since fixed these. Verify each fix actually resolves it and has a regression test, and flag regressions the fixes introduced. Do NOT go hunting for new nits: report a new finding only if it is a user-visible/behavioural defect or spec violation in changed code, and cite file:line.\n${items.map(([k, v]) => `- ${k} [${v.severity}] ${v.title}`).join("\n")}`;
}

export function consolidateReview(cwd, fd, lensSchema, wantLenses = null, { free = false } = {}) {
  const rdir = path.join(cwd, fd, "reports");
  const files = listLane(rdir, /^review-[a-z0-9-]+\.json$/).filter((n) => n !== "review-consolidated.json");
  if (!files.length) return { ok: false, error: "no reports/review-<lens>.json files" };
  const errors = [], dropped = [], map = new Map(), lenses = [];
  for (const n of files) {
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(rdir, n), "utf8")); } catch (e) { errors.push(`${n} unreadable: ${e.message}`); continue; }
    const errs = validate(lensSchema, data);
    if (errs.length) { errors.push(`${n} invalid: ${errs.slice(0, 3).join("; ")}`); continue; }
    const lens = n.replace(/^review-|\.json$/g, "");
    if (data.lens !== lens) { errors.push(`${n}: "lens" must equal "${lens}"`); continue; }
    lenses.push(lens);
    for (const f of data.findings) {
      const c = parseCitation(f.citation);
      if (!c) { dropped.push({ lens, title: f.title, reason: "no valid file:line citation" }); continue; }
      const key = `${c.file}:${c.line}`;
      const e = map.get(key) || { citation: f.citation.trim(), severity: "minor", lenses: [], titles: [], rationale: [], fix: [], mtime: 0 };
      e.mtime = Math.max(e.mtime, fs.statSync(path.join(rdir, n)).mtimeMs);
      if (RANK[f.severity] > RANK[e.severity]) e.severity = f.severity;
      if (!e.lenses.includes(lens)) e.lenses.push(lens);
      e.titles.push(f.title); e.rationale.push(f.rationale); e.fix.push(f.fix);
      map.set(key, e);
    }
  }
  if (wantLenses) for (const l of wantLenses) if (!lenses.includes(l) && !errors.some((e) => e.startsWith(`review-${l}.json`))) errors.push(`review-${l}.json is missing`);
  if (errors.length) return { ok: false, error: errors.join("; ") };
  const waivers = readWaivers(cwd, fd);
  // Convergence: from the 3rd consolidation on, a NEW non-blocker finding (not seen in earlier rounds) is a follow-up, not a gate.
  const hist = readReviewHistory(cwd, fd);
  const round = free ? Math.max(hist.rounds, 1) : hist.rounds + 1;
  const resolvedMap = readResolved(cwd, fd);
  const demote = round > FOLLOWUP_AFTER_ROUND;
  const findings = [...map.entries()].map(([k, f]) => {
    let o = resolvedMap[k] ? { ...f, resolved: resolvedMap[k] } : f;
    if (demote && f.severity === "major" && !hist.seen[k]) o = { ...o, followUp: true };
    return waivers[k] && BLOCKING.has(f.severity) && !o.followUp ? { ...o, waived: waivers[k] } : o;
  }).sort((a, b) => RANK[b.severity] - RANK[a.severity]);
  const followUps = findings.filter((f) => f.followUp);
  const blocking = findings.filter((f) => BLOCKING.has(f.severity) && !f.waived && !f.followUp && !f.resolved);
  const lensesWithBlocking = [...new Set(blocking.flatMap((f) => f.lenses))].sort();
  const verdict = blocking.length ? "changes-requested" : "approve";
  const md = [`# Review (consolidated from ${lenses.length} lenses: ${lenses.join(", ")})`, "",
    ...findings.map((f) => `- **${f.severity}${f.waived ? " (WAIVED by user)" : ""}${f.resolved ? " (RESOLVED in " + f.resolved.commit + ")" : ""}${f.followUp ? " (FOLLOW-UP, new after round " + FOLLOWUP_AFTER_ROUND + ", not blocking)" : ""}** \`${f.citation}\` [${f.lenses.join(", ")}] ${[...new Set(f.titles)].join(" / ")}\n  - Problem: ${[...new Set(f.rationale)].join(" ")}\n  - Fix: ${[...new Set(f.fix)].join(" ")}${f.waived ? `\n  - Waiver reason: ${f.waived}` : ""}`),
    ...(findings.length ? [] : ["No findings."]),
    ...(dropped.length ? ["", `Dropped (uncited): ${dropped.length}`, ...dropped.map((d) => `- ${d.lens}: ${d.title}`)] : []),
    "", `Review round: ${round}`, `Verdict: ${verdict}`, ""].join("\n");
  fs.writeFileSync(path.join(rdir, "review.md"), md);
  if (!free) writeReviewHistory(cwd, fd, hist, findings);
  fs.writeFileSync(path.join(rdir, "review-consolidated.json"), JSON.stringify({ lens: "consolidated", lenses, verdict, round, blocking: blocking.length, followUps: followUps.length, lensesWithBlocking, findings, dropped }, null, 2));
  return { ok: true, verdict, round, followUps: followUps.length, lenses, blocking: blocking.length, lensesWithBlocking, findings: findings.length, dropped: dropped.length };
}

const resolvedFile = (cwd, fd) => path.join(cwd, fd, "reports", "resolved-findings.json");
export function readResolved(cwd, fd) { try { return JSON.parse(fs.readFileSync(resolvedFile(cwd, fd), "utf8")); } catch { return {}; } }

/** Open blocking findings of the last consolidation: the scope of a targeted verify_fix check. */
export function openBlocking(cwd, fd) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(cwd, fd, "reports", "review-consolidated.json"), "utf8"));
    return (c.findings || []).filter((f) => BLOCKING.has(f.severity) && !f.waived && !f.followUp && !f.resolved).map((f) => ({ citation: f.citation, severity: f.severity, title: [...new Set(f.titles)].join(" / ") }));
  } catch { return []; }
}

/**
 * verify_fix: mark earlier blocking findings resolved by a commit (must exist, and touch the cited file) after a targeted
 * reviewer confirmed the fix. Does not count against the review cap. Re-run consolidate_review afterwards to apply.
 */
export function resolveFindings(cwd, fd, items) {
  const res = readResolved(cwd, fd), open = openBlocking(cwd, fd), errors = [];
  for (const it of items) {
    const c = parseCitation(it?.citation || "");
    if (!c) { errors.push(`${it?.citation}: not a file:line citation`); continue; }
    const key = `${c.file}:${c.line}`;
    if (!open.some((o) => { const oc = parseCitation(o.citation); return oc && `${oc.file}:${oc.line}` === key; })) { errors.push(`${key}: not an open blocking finding`); continue; }
    if (!/^[0-9a-f]{7,40}$/i.test(String(it.commit || ""))) { errors.push(`${key}: commit sha required`); continue; }
    try {
      execFileSync("git", ["cat-file", "-e", `${it.commit}^{commit}`], { cwd, stdio: "ignore" });
      const touched = execFileSync("git", ["show", "--name-only", "--format=", it.commit], { cwd, encoding: "utf8" }).split("\n").map((s) => s.trim());
      if (!touched.includes(c.file)) { errors.push(`${key}: commit ${it.commit} does not touch ${c.file}`); continue; }
    } catch { errors.push(`${key}: commit ${it.commit} not found`); continue; }
    res[key] = { commit: it.commit, at: new Date().toISOString() };
  }
  if (errors.length) return { ok: false, error: errors.join("; ") };
  fs.writeFileSync(resolvedFile(cwd, fd), JSON.stringify(res, null, 2));
  return { ok: true, resolved: Object.keys(res).length };
}

/** Review gate: lens reports must be consolidated (fresh) with no unresolved blocking findings. */
export function reviewProblems(cwd, fd) {
  const rdir = path.join(cwd, fd, "reports");
  const files = listLane(rdir, /^review-[a-z0-9-]+\.json$/).filter((n) => n !== "review-consolidated.json");
  if (!files.length) return [];
  const cf = path.join(rdir, "review-consolidated.json");
  if (!fs.existsSync(cf)) return ["lens reviews not consolidated (run harness_state action=consolidate_review)"];
  const out = [];
  const cm = fs.statSync(cf).mtimeMs;
  for (const n of files) if (fs.statSync(path.join(rdir, n)).mtimeMs > cm + 1) out.push(`${n} is newer than the consolidated review (re-run consolidate_review)`);
  try {
    const c = JSON.parse(fs.readFileSync(cf, "utf8"));
    if (c.blocking > 0) out.push(`${c.blocking} unresolved blocking review finding(s) in lenses: ${c.lensesWithBlocking.join(", ")}`);
  } catch (e) { out.push(`review-consolidated.json unreadable: ${e.message}`); }
  return out;
}

/** Re-run rounds of blocking lenses are capped (counter review-rounds); the initial consolidation (no wantLenses) is free. */
export function reviewRerun(state, want, cap = 2) {
  if (!want || !want.length) return { ok: true, round: 0 };
  const c = state.counters["review-rounds"] || { count: 0, cap };
  c.cap = cap; c.count += 1; state.counters["review-rounds"] = c;
  if (c.count > cap) return { ok: false, error: `review re-run cap exceeded (${c.count - 1}/${cap} rounds used): stop and escalate to the user with the remaining blocking findings` };
  return { ok: true, round: c.count };
}

/** Files changed on the feature branch vs its base (state.worktree.base unless it is HEAD/missing, then the default branch); merge-base diff so base-branch progress is ignored. */
export function reviewChangedFiles(cwd, wtBase, fallbackBase) {
  const base = wtBase && wtBase !== "HEAD" ? wtBase : fallbackBase;
  try { return execFileSync("git", ["diff", "--name-only", `${base}...HEAD`], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").map((s) => s.trim()).filter(Boolean); } catch { return []; }
}
