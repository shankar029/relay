import fs from "node:fs";
import path from "node:path";

/** Default loop caps per stage; override with relay.config.json "caps": { docReview, specApproval, designApproval, impl, verify, review, noProgress }. */
export const DEFAULT_CAPS = { docReview: 5, specApproval: 5, designApproval: 5, impl: 4, verify: 6, review: 4, noProgress: 2 };

export function capsOf(cfg) {
  const out = { ...DEFAULT_CAPS };
  for (const [k, v] of Object.entries(cfg?.caps || {})) if (k in out && Number.isInteger(v) && v > 0) out[k] = v;
  if (Number.isInteger(cfg?.docReview?.maxRounds) && cfg.docReview.maxRounds > 0 && !(Number.isInteger(cfg?.caps?.docReview))) out.docReview = cfg.docReview.maxRounds;
  return out;
}

/** Cap for a harness counter name (undefined for counters without a stage cap). */
export function capFor(name, caps) {
  if (name === "review-rounds") return caps.review;
  if (name === "verify-rounds") return caps.verify;
  if (name === "spec-rounds") return caps.specApproval;
  if (name === "design-rounds") return caps.designApproval;
  if (/^impl-/.test(name)) return caps.impl;
  if (/^docreview-/.test(name)) return caps.docReview;
  return undefined;
}

const sigFile = (cwd, fd) => path.join(cwd, fd, "reports", "progress-sigs.json");

/**
 * Budget safeguard against loops that cannot converge: records the set of unresolved finding keys per loop; when the same
 * non-empty set repeats `limit` consecutive times the loop is stalled and must escalate to the human even if rounds remain.
 */
export function noProgress(cwd, fd, loop, keys, limit = DEFAULT_CAPS.noProgress) {
  let all = {};
  try { all = JSON.parse(fs.readFileSync(sigFile(cwd, fd), "utf8")); } catch { /* first use */ }
  const sig = [...new Set(keys)].sort().join("|");
  const prev = all[loop] || { sig: "", repeats: 0 };
  const repeats = sig && sig === prev.sig ? prev.repeats + 1 : 0;
  all[loop] = { sig, repeats };
  fs.mkdirSync(path.dirname(sigFile(cwd, fd)), { recursive: true });
  fs.writeFileSync(sigFile(cwd, fd), JSON.stringify(all, null, 2));
  const stalled = !!sig && repeats >= limit;
  return { stalled, repeats, message: stalled ? `NO PROGRESS: the same ${keys.length} unresolved item(s) survived ${repeats + 1} consecutive rounds of ${loop}; stop looping and escalate to the user (waive, accept, or change approach) instead of using more rounds` : "" };
}
