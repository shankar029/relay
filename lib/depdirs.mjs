// Dependency-directory sharing for slice worktrees, without naming any ecosystem: untracked, git-ignored
// top-level directories of the feature worktree (installed dependencies, build caches) are linked into
// slice worktrees so slices can run checks without reinstalling.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SKIP = new Set([".ai", ".relay", ".git"]);

/** Top-level git-ignored, untracked directories of `dir` (or the explicit `configured` list). */
export function dependencyDirs(dir, configured) {
  if (Array.isArray(configured)) return configured.filter((n) => fs.existsSync(path.join(dir, n)));
  try {
    const out = execFileSync("git", ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"], { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return out.split(/\r?\n/).filter((l) => /^[^/]+\/$/.test(l)).map((l) => l.slice(0, -1)).filter((n) => !SKIP.has(n));
  } catch { return []; }
}

export function linkDeps(src, dest, configured) {
  const linked = [];
  for (const n of dependencyDirs(src, configured)) {
    try { fs.symlinkSync(path.join(src, n), path.join(dest, n), "junction"); linked.push(n); } catch { /* slice runs without this dir */ }
  }
  return linked;
}

/** Remove every top-level symlink in `dest` (never traverses into the target), so worktree removal cannot touch shared dirs. */
export function unlinkDeps(dest) {
  try {
    for (const e of fs.readdirSync(dest)) {
      const p = path.join(dest, e);
      try { if (fs.lstatSync(p).isSymbolicLink()) fs.unlinkSync(p); } catch { /* none */ }
    }
  } catch { /* no dir */ }
}
