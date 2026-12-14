import fs from "node:fs";
import path from "node:path";
import { sha256File } from "./state.mjs";

/**
 * Reconcile state with what is on disk after a crash/EPERM: an interrupted impl step whose report exists (written after the
 * step began) is finished; an interrupted slice whose recorded commit is already in HEAD is merged. Mutates state; returns what changed.
 * `isAncestor(commit, repo)` is injected so the logic stays git-free and testable.
 */
export function reconcile(state, cwd, fd, isAncestor = () => false) {
  const changed = [];
  for (const [id, s] of Object.entries(state.slices || {})) {
    if (s.status === "interrupted" && s.commit && isAncestor(s.commit, s.repo)) { s.status = "merged"; changed.push(`slice ${id}: interrupted -> merged (commit ${s.commit.slice(0, 8)} is in HEAD)`); }
  }
  for (const [id, st] of Object.entries(state.steps || {})) {
    if (st.status !== "interrupted") continue;
    const m = /^impl-(.+)$/.exec(id);
    if (!m || st.agent !== "relay-implementor") continue;
    const rel = `${fd}/reports/impl-${m[1]}.md`, abs = path.join(cwd, rel);
    if (!fs.existsSync(abs) || fs.statSync(abs).size < 20) continue;
    if (st.startedAt && fs.statSync(abs).mtimeMs < Date.parse(st.startedAt)) continue;
    if (state.slices?.[m[1]]?.status !== "merged") continue;
    st.status = "done"; delete st.error; st.outputs = [{ path: rel, sha256: sha256File(abs) }]; st.finishedAt = new Date().toISOString();
    changed.push(`step ${id}: interrupted -> done (report exists and slice is merged)`);
  }
  return changed;
}

/** Drop pending questions that were answered: exact match, or one text contains the other (case-insensitive). */
export function matchQuestion(question, answered) {
  const a = String(question).trim().toLowerCase(), b = String(answered || "").trim().toLowerCase();
  return !!b && (a === b || a.includes(b) || b.includes(a));
}
