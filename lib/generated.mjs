import { globToRegExp } from "./policy.mjs";

/**
 * Compact report of harness reverts: a short list prints names; a long one prints a count and the top directories.
 * `generated` (relay.config.json "generated": [globs]) marks build output so it is counted separately and never listed.
 */
export function summarizeReverts(files, generated = [], maxNames = 6) {
  const uniq = [...new Set(files)];
  const res = generated.map((g) => globToRegExp(g));
  const gen = uniq.filter((f) => res.some((r) => r.test(f)));
  const rest = uniq.filter((f) => !gen.includes(f));
  const dirs = (list) => {
    const n = new Map();
    for (const f of list) { const d = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) + "/" : "./"; n.set(d, (n.get(d) || 0) + 1); }
    return [...n.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([d, c]) => `${d} (${c})`).join(", ");
  };
  const parts = [];
  if (rest.length) parts.push(rest.length <= maxNames ? rest.join(", ") : `${rest.length} files in ${dirs(rest)}`);
  if (gen.length) parts.push(`${gen.length} generated file(s) restored in ${dirs(gen)}`);
  return parts.join("; ");
}
