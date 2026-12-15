// Baseline-regression gating and generic flaky handling for check commands. Nothing here knows
// what the commands are: it only compares exit status against what the base commit did.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const digest = (text) => crypto.createHash("sha256").update(String(text || "")).digest("hex").slice(0, 16);

const baselineFile = (featureAbsDir) => path.join(featureAbsDir, "baseline-checks.json");

export function loadBaselineChecks(featureAbsDir) {
  try { return JSON.parse(fs.readFileSync(baselineFile(featureAbsDir), "utf8")); } catch { return null; }
}

/** Merge per-check baseline records ({ok, digest, head}) and persist; baseSha is the commit they ran on. */
export function saveBaselineChecks(featureAbsDir, baseSha, records) {
  const prev = loadBaselineChecks(featureAbsDir) || { baseSha, checks: {} };
  const out = { baseSha: baseSha || prev.baseSha, checks: { ...prev.checks, ...records } };
  fs.mkdirSync(featureAbsDir, { recursive: true });
  fs.writeFileSync(baselineFile(featureAbsDir), JSON.stringify(out, null, 2));
  return out;
}

/**
 * Classify one check run. `reruns` are the exit-ok results of isolated re-runs after a first failure.
 * pass | flaky-pass (failed, then passed on rerun) | preexisting (also failed at baseline) | fail (new failure).
 */
export function classify({ ok, reruns = /** @type {boolean[]} */ ([]), baseline }) {
  if (ok) return "pass";
  if (reruns.some(Boolean)) return "flaky-pass";
  if (baseline && baseline.ok === false) return "preexisting";
  return "fail";
}

/** A status blocks the gate only when it is a new failure. */
export const blocks = (status) => status === "fail";

/** Run `run()` once; on failure rerun up to `reruns` times (stops at first pass). `run` returns {ok}. */
export async function runWithReruns(run, reruns = 2) {
  const first = await run();
  const again = /** @type {boolean[]} */ ([]);
  const runs = /** @type {any[]} */ ([]);
  if (!first.ok) for (let i = 0; i < reruns; i++) { const r = await run(); runs.push(r); again.push(!!r.ok); if (r.ok) break; }
  return { first, again, runs, last: again.length ? { ok: again[again.length - 1] } : first };
}

/** Failing units named in check output by the user-configured regex (capture group 1; global). Empty when unset/no match. */
export function failingUnits(output, pattern) {
  if (!pattern) return [];
  let re;
  try { re = new RegExp(pattern, "gm"); } catch { return []; }
  const out = new Set();
  for (const m of String(output || "").matchAll(re)) if (m[1]) out.add(m[1].trim());
  return [...out].slice(0, 20);
}

/** Fill {units} in a user-configured rerun template (each unit shell-quoted by `quote`); null when it cannot target. */
export function unitRerunCommand(tpl, units, quote = (v) => `"${String(v).replace(/"/g, '""')}"`) {
  if (!tpl || !units.length || !tpl.includes("{units}")) return null;
  return tpl.replace("{units}", units.map(quote).join(" "));
}

/** Human line for a status, used in check output and pr.md. */
export function describe(status, key) {
  return { "flaky-pass": `FLAKY-PASS ${key} (failed, passed on isolated rerun; evidence kept)`, preexisting: `PRE-EXISTING ${key} (also failing at baseline; excluded from the gate)`, fail: `FAIL ${key}`, pass: `PASS ${key}` }[status];
}

/** Markdown note for pr.md / verifier text: what was already failing at baseline. */
export function baselineNote(baseline) {
  if (!baseline) return "Baseline: not recorded.";
  const bad = Object.entries(baseline.checks || {}).filter(([, v]) => v.ok === false).map(([k]) => k);
  return bad.length ? `Baseline (${(baseline.baseSha || "?").slice(0, 8)}): already failing before this change: ${bad.join(", ")}.` : `Baseline (${(baseline.baseSha || "?").slice(0, 8)}): all configured checks passed.`;
}
