import fs from "node:fs";
import path from "node:path";

const extFile = (cwd, fd) => path.join(cwd, fd, "reports", "ownership-extensions.json");

export function readExtensions(cwd, fd) {
  try { return JSON.parse(fs.readFileSync(extFile(cwd, fd), "utf8")); } catch { return {}; }
}

/** Orchestrator-approved extension of one slice's owned globs; recorded in decisions.md, no re-plan. */
export function addExtension(cwd, fd, slice, globs, reason) {
  if (!slice || !Array.isArray(globs) || !globs.length || globs.some((g) => typeof g !== "string" || !g.trim())) return { ok: false, error: "extend_ownership needs a slice and a non-empty list of globs" };
  if (globs.some((g) => /^(\/|[a-z]:|\.\.)|(^|\/)\.\.(\/|$)|^\*\*?$/i.test(g.trim()))) return { ok: false, error: "globs must be repo-relative and specific (no absolute paths, .. or a bare **)" };
  if (!String(reason || "").trim()) return { ok: false, error: "a reason is required (it is recorded in decisions.md)" };
  const all = readExtensions(cwd, fd);
  all[slice] = [...new Set([...(all[slice] || []), ...globs.map((g) => g.trim())])];
  fs.mkdirSync(path.dirname(extFile(cwd, fd)), { recursive: true });
  fs.writeFileSync(extFile(cwd, fd), JSON.stringify(all, null, 2));
  fs.appendFileSync(path.join(cwd, fd, "decisions.md"), `\n- ownership extended for slice ${slice}: ${globs.join(", ")}. Reason: ${reason}\n`);
  return { ok: true, globs: all[slice] };
}

/** Files named by open (blocking, unwaived) review findings: a fix pass may touch exactly these. */
export function citedFiles(cwd, fd) {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(cwd, fd, "reports", "review-consolidated.json"), "utf8"));
    return [...new Set((c.findings || []).filter((f) => (f.severity === "blocker" || f.severity === "major") && !f.waived && !f.followUp && !f.resolved)
      .map((f) => /^(.+?):\d+/.exec(String(f.citation).trim())?.[1]).filter(Boolean))];
  } catch { return []; }
}

/** Globs a slice's implementor may write: plan files and tests, approved extensions, and (fix pass) cited files. */
export function ownedFor(cwd, fd, slice, { fixPass = false } = {}) {
  return [...slice.files.own, ...(slice.tests || []), ...(readExtensions(cwd, fd)[slice.id] || []), ...(fixPass ? citedFiles(cwd, fd) : [])];
}
