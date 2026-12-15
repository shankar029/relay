import fs from "node:fs";
// Per-run usage accounting and budget caps (relay.config.json "budget": {maxSubagentCalls, maxTokens}).

export function addUsage(state, agent, { tokens = 0, turns = 0 } = {}) {
  const u = (state.usage ||= { subagentCalls: 0, tokens: 0, turns: 0, byAgent: {} });
  u.subagentCalls += 1;
  u.tokens += tokens;
  u.turns += turns;
  const a = (u.byAgent[agent] ||= { calls: 0, tokens: 0 });
  a.calls += 1;
  a.tokens += tokens;
  return u;
}

/** Default maxSubagentCalls: 60 for one repo, +40 per additional repo (a 3-repo feature used ~100 in the v0.5.0 pilot). */
export function defaultMaxSubagentCalls(repoCount = 1) {
  return 60 + 40 * Math.max(0, Math.floor(repoCount) - 1);
}

/** Non-blocking note once usage reaches 80% of a cap (null otherwise). */
export function budgetWarning(state, budget = {}) {
  const u = state.usage || { subagentCalls: 0, tokens: 0 };
  const out = [];
  if (budget.maxSubagentCalls && u.subagentCalls >= 0.8 * budget.maxSubagentCalls) out.push(`${u.subagentCalls}/${budget.maxSubagentCalls} subagent calls used`);
  if (budget.maxTokens && u.tokens >= 0.8 * budget.maxTokens) out.push(`${u.tokens}/${budget.maxTokens} tokens used`);
  return out.length ? `budget warning: ${out.join(", ")}. Plan the remaining work (or ask the user to raise relay.config.json budget) before it is exhausted.` : null;
}

// Returns a refusal message when delegating `n` more calls would exceed a cap, else null.
export function budgetProblem(state, budget = {}, n = 1) {
  const u = state.usage || { subagentCalls: 0, tokens: 0 };
  if (budget.maxSubagentCalls != null && u.subagentCalls + n > budget.maxSubagentCalls) {
    return `budget exceeded: ${u.subagentCalls}/${budget.maxSubagentCalls} subagent calls used. Stop delegating and report to the user (raise budget.maxSubagentCalls in relay.config.json to continue).`;
  }
  if (budget.maxTokens != null && u.tokens >= budget.maxTokens) {
    return `budget exceeded: ${u.tokens}/${budget.maxTokens} tokens used. Stop delegating and report to the user (raise budget.maxTokens in relay.config.json to continue).`;
  }
  return null;
}

// Sums pi assistant-message usage defensively (field names vary across providers).
export function messageTokens(usage) {
  if (!usage || typeof usage !== "object") return 0;
  if (Number.isFinite(usage.totalTokens)) return usage.totalTokens;
  return ["input", "output", "cacheRead", "cacheWrite"].reduce((s, k) => s + (Number.isFinite(usage[k]) ? usage[k] : 0), 0);
}

/** Rough call forecast: fixed pipeline overhead + implement/verify/review per slice, scaled by repos. */
export function forecastCalls({ slices = 1, repos = 1 } = {}) {
  const n = Math.max(1, slices);
  return 14 + 4 * n + 6 * Math.max(0, repos - 1);
}

const extraFile = (featureAbsDir) => `${featureAbsDir}/reports/budget.json`;

export function extraCalls(featureAbsDir) {
  try { return Number(JSON.parse(fs.readFileSync(extraFile(featureAbsDir), "utf8")).extra) || 0; } catch { return 0; }
}

/** Orchestrator-approved extension of maxSubagentCalls for this feature (recorded on disk, config untouched). */
export function extendBudget(featureAbsDir, count) {
  const extra = extraCalls(featureAbsDir) + Math.max(0, Math.floor(count));
  fs.mkdirSync(`${featureAbsDir}/reports`, { recursive: true });
  fs.writeFileSync(extraFile(featureAbsDir), JSON.stringify({ extra }, null, 2));
  return extra;
}

export function withExtra(budget, extra) {
  return budget.maxSubagentCalls != null && extra ? { ...budget, maxSubagentCalls: budget.maxSubagentCalls + extra } : budget;
}