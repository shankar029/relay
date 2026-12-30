// Host-neutral helpers for the GitHub Copilot port: agent translation, tier->model mapping,
// install planning and the preToolUse guard decision. Dependency-free ESM.
import fs from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "./frontmatter.mjs";
import { checkRead, checkWrite, bashConfinementProblem } from "./policy.mjs";
import { holdoutAccessProblem } from "./holdout.mjs";

// pi tool -> Copilot tool alias (https://docs.github.com/en/copilot/reference/custom-agents-configuration)
const ALIAS = { read: "read", grep: "search", find: "search", ls: "search", bash: "execute", edit: "edit", write: "edit", relay_set_passes: "relay/relay_set_passes" };

export const COPILOT_ADDENDUM = `
## Running in GitHub Copilot (not pi)

The Relay MCP server provides the gate tools as \`relay/harness_state\`, \`relay/relay_approval\`, \`relay/relay_checks\`,
\`relay/relay_secret_scan\`, \`relay/relay_pr\` and \`relay/relay_subagent\`. Use them exactly as the skill describes. Delegate ONLY through
\`relay_subagent\` (each worker gets its own process and, for implementors, its own worktree); do not use the built-in
task/agent delegation. state.json is written only by \`harness_state\`. For approvals, ask the user with your ask tool, wait for the
answer, then record it with \`relay_approval\` decision=approved|rejected. Never record an approval the user did not give.
The user starting a Relay run is explicit approval for what the skill needs: creating the feature branch and sibling worktree at init
(pass worktree=false to stay in place if the user asks) and delegating through relay_subagent. These Relay rules take precedence over
generic host rules about git state and delegation. Opening a PR still needs the user's explicit confirmation (relay_pr is confirm-gated); never open one unasked.
Read \`references/copilot-host.md\` in the relay skill for what the hook enforces and what stays instruction-only.
`;

/** Resolve the Copilot model id for a tier: relay.config.json `copilotTiers`, else the pi mapping minus its provider prefix. */
export function copilotModel(config, tier) {
  const c = config || {};
  const m = c.copilotTiers?.[tier] ?? c.tiers?.[tier];
  if (!m) return null;
  return String(m).replace(/^[^/]+\//, "");
}

export function toCopilot(text, { config = null, orchestrator = false } = {}) {
  const { data, body } = parseFrontmatter(text);
  const tools = [...new Set((data.tools || "").split(",").map((t) => t.trim()).map((t) => ALIAS[t]).filter(Boolean))];
  if (orchestrator) tools.push("relay/*");
  const model = (orchestrator && config?.copilotOrchestrator) || copilotModel(config, data.tier);
  const lines = ["---", `name: ${data.name}`, `description: ${JSON.stringify(data.description)}`, `tools: [${tools.map((t) => JSON.stringify(t)).join(", ")}]`];
  if (model) lines.push(`model: ${JSON.stringify(model)}`);
  lines.push("---", "");
  return lines.join("\n") + body.replace(/^\r?\n/, "") + (orchestrator ? COPILOT_ADDENDUM : "");
}

const listFiles = (dir, base = dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? listFiles(p, base) : [path.relative(base, p).split(path.sep).join("/")];
  });

/**
 * Plan an install. Returns [{ path, content } | { path, copyFrom }] with absolute paths under `dest`.
 * layout "repo"/"home": agents + skill + hook; layout "plugin": plugin.json + agents/ + skills/ + hooks.json.
 */
export function planInstall({ root, dest, layout = "repo", config = null, guard = true }) {
  const items = [];
  const agentsDir = layout === "plugin" ? "agents" : layout === "home" ? "agents" : ".github/agents";
  const skillsDir = layout === "plugin" ? "skills" : layout === "home" ? "skills" : ".github/skills";
  const hooksFile = layout === "plugin" ? "hooks.json" : layout === "home" ? "hooks/relay-guard.json" : ".github/hooks/relay-guard.json";
  const toolDir = layout === "plugin" ? "relay-runtime" : layout === "home" ? "relay" : ".github/relay";
  const at = (p) => path.join(dest, ...p.split("/"));

  for (const f of fs.readdirSync(path.join(root, "agents")).filter((f) => f.endsWith(".md"))) {
    const name = f.replace(/\.md$/, "");
    const content = toCopilot(fs.readFileSync(path.join(root, "agents", f), "utf8"), { config, orchestrator: name === "relay" });
    items.push({ path: at(`${agentsDir}/${name}.agent.md`), content });
  }
  const skillSrc = path.join(root, "skills", "relay");
  for (const rel of listFiles(skillSrc)) items.push({ path: at(`${skillsDir}/relay/${rel}`), copyFrom: path.join(skillSrc, rel) });

  // Runtime shipped next to the agents: gates (MCP server + handlers), guard hook, schemas.
  const rtFiles = [
    ...fs.readdirSync(path.join(root, "lib")).filter((f) => f.endsWith(".mjs")).map((f) => `lib/${f}`),
    "mcp/server.mjs", "scripts/copilot-guard.mjs", "package.json", "templates/lessons.md",
    ...fs.readdirSync(path.join(root, "schemas")).map((f) => `schemas/${f}`),
  ].filter((rel) => fs.existsSync(path.join(root, rel)));
  for (const rel of rtFiles) items.push({ path: at(`${toolDir}/${rel}`), copyFrom: path.join(root, rel) });
  const rtDir = layout === "plugin" ? "${PLUGIN_ROOT}/relay-runtime" : at(toolDir);
  const mcpServers = { relay: { command: "node", args: [`${rtDir}/mcp/server.mjs`], tools: ["*"] } };
  // repo layout: Copilot reads .mcp.json from the repository root; home/plugin: a standalone file for --additional-mcp-config or `/mcp add`
  items.push({ path: at(layout === "repo" ? ".mcp.json" : layout === "plugin" ? ".mcp.json" : "relay/relay-mcp.json"), content: JSON.stringify({ mcpServers }, null, 2) + "\n", mergeJson: layout === "repo" });
  if (guard) {
    const script = layout === "plugin" ? "${PLUGIN_ROOT}/relay-runtime/scripts/copilot-guard.mjs" : path.join(at(toolDir), "scripts", "copilot-guard.mjs");
    const cmd = `node "${script}"`;
    const hooks = { version: 1, hooks: { preToolUse: [{ type: "command", bash: cmd, powershell: cmd, timeoutSec: 10 }] } };
    items.push({ path: at(hooksFile), content: JSON.stringify(hooks, null, 2) + "\n" });
  }  if (layout === "plugin") {
    const manifest = { name: "relay", description: "Relay: requirement-to-PR orchestrator and specialist agents", version: "0.1.0", agents: "agents/", skills: "skills/", ...(guard ? { hooks: "hooks.json" } : {}) };
    items.push({ path: at("plugin.json"), content: JSON.stringify(manifest, null, 2) + "\n" });
  }
  return items;
}

export function applyInstall(items, { dryRun = false } = {}) {
  for (const it of items) {
    if (!dryRun) {
      fs.mkdirSync(path.dirname(it.path), { recursive: true });
      if (it.copyFrom) fs.copyFileSync(it.copyFrom, it.path);
      else if (it.mergeJson && fs.existsSync(it.path)) {
        const cur = JSON.parse(fs.readFileSync(it.path, "utf8")); const add = JSON.parse(it.content);
        fs.writeFileSync(it.path, JSON.stringify({ ...cur, mcpServers: { ...(cur.mcpServers || {}), ...add.mcpServers } }, null, 2) + "\n");
      } else fs.writeFileSync(it.path, it.content);
    }
  }
  return items.map((i) => i.path);
}

const ROLE_RE = /^relay(-[a-z-]+)?$/;

/** Find the active feature dir (.ai/<slug>): RELAY_SLUG, else the most recently modified .ai/*\/state.json. */
export function activeFeatureDir(cwd, env = process.env) {
  if (env.RELAY_SLUG) return `.ai/${env.RELAY_SLUG}`;
  const ai = path.join(cwd, ".ai");
  if (!fs.existsSync(ai)) return null;
  let best = null;
  for (const d of fs.readdirSync(ai, { withFileTypes: true })) {
    const st = d.isDirectory() && path.join(ai, d.name, "state.json");
    if (st && fs.existsSync(st)) {
      const t = fs.statSync(st).mtimeMs;
      if (!best || t > best.t) best = { t, dir: `.ai/${d.name}` };
    }
  }
  return best?.dir ?? null;
}

/** Paths written by an apply_patch-style string patch (Add/Update/Delete File, Move to). */
export function patchPaths(patch) {
  const out = [];
  for (const m of String(patch).matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/gm)) out.push(m[1]);
  return out;
}

const STATE_WRITE_RE = /(>|\btee\b|Set-Content|Out-File|Add-Content|\bsed\s+-i|\bmv\b|\bcp\b|\brm\b|\bdel\b|Remove-Item|Move-Item|Copy-Item|Rename-Item|write(File|Text)|\bdd\b)/i;
const stateOf = (cwd, featureDir) => { try { return JSON.parse(fs.readFileSync(path.join(cwd, featureDir, "state.json"), "utf8")); } catch { return null; } };

/** True when cwd holds a Relay feature (.ai/<slug>/state.json) or has a `<dir>.relay-worktrees` sibling from a worktree-mode run. */
export function relayFeatureHere(cwd) {
  try {
    if (activeFeatureDir(cwd, {})) return true;
    return fs.existsSync(path.join(path.dirname(cwd), `${path.basename(cwd)}.relay-worktrees`));
  } catch { return false; }
}

/**
 * preToolUse decision for a Copilot hook payload (camelCase). Returns null to leave default behaviour,
 * or { permissionDecision: "deny", permissionDecisionReason }.
 * Role = payload.agentType/agentName (sub-agents) or env.RELAY_ROLE (hook subprocesses inherit the launching env; the
 * root agent carries no agentType). Relay roles get the full policy. Every other session gets only the universal rules:
 * nobody writes .ai/<slug>/state.json except through the relay MCP tools, nobody reads a holdout dir except the roles
 * policy allows, and `git push` of a Relay feature is blocked before the pr phase and never forced.
 * Fails closed on a guarded role with unreadable input.
 */
export function guardDecision(payload, env = process.env) {
  const cwd0 = payload.cwd || process.cwd();
  // The App (and an interactive CLI) cannot set RELAY_ROLE and the root hook payload carries no agent name:
  // a non-worker session in a directory with a Relay feature (or a Relay worktrees sibling) is treated as the orchestrator.
  const inferred = !env.RELAY_CHILD && relayFeatureHere(cwd0) ? "relay" : "";
  const role = payload.agentType || payload.agentName || env.RELAY_ROLE || inferred;
  const relayRole = ROLE_RE.test(role);
  const cwd = payload.cwd || process.cwd();
  const featureDir = activeFeatureDir(cwd, env) || ".ai/_none";
  const who = relayRole ? role : "session";
  const deny = (why) => ({ permissionDecision: "deny", permissionDecisionReason: `relay guard (${who}): ${why}` });
  let args = payload.toolArgs;
  if (typeof args === "string") {
    try { args = JSON.parse(args); } catch {
      if (String(payload.toolName || "").toLowerCase() !== "apply_patch") return relayRole ? deny("unparseable tool arguments") : null;
      args = { patch: args }; // apply_patch passes the raw patch text
    }
  }
  args = args || {};
  const tool = String(payload.toolName || "").toLowerCase();
  const rel = (p) => path.relative(cwd, path.resolve(cwd, String(p || ""))).split(path.sep).join("/");
  const isStatePath = (r) => /(^|\/)\.ai\/[^/]+\/state\.json$/.test(r) || /(^|\/)\.ai\/[^/]+\/state\.json\.tmp[^/]*$/.test(r);
  let owned = ["**"];
  try { if (env.RELAY_OWNED) owned = JSON.parse(env.RELAY_OWNED); } catch { if (relayRole) return deny("unreadable RELAY_OWNED"); }
  const isWrite = ["create", "edit", "write", "str_replace_editor", "apply_patch", "str_replace"].includes(tool);
  if (isWrite) {
    const targets = tool === "apply_patch" || args.patch ? patchPaths(args.patch || args.input || "") : [args.path || args.file_path || args.filePath];
    if (tool === "apply_patch" && !targets.length) return relayRole ? deny("apply_patch with no parseable file path") : null;
    for (const raw of targets) {
      const target = rel(raw);
      if (isStatePath(target)) return deny(`cannot write ${target}: state.json changes only through the relay harness_state tool`);
      if (!relayRole) continue;
      const r = checkWrite({ role, rel: target, featureDir, owned });
      if (r) return deny(`cannot write ${target}: ${r}`);
    }
  }
  if (["view", "read"].includes(tool)) {
    const r = checkRead({ role: relayRole ? role : "relay", rel: rel(args.path || args.file_path || args.filePath) });
    if (r && (relayRole || /(^|\/)\.ai\/[^/]+\/holdout\//.test(rel(args.path || args.file_path || args.filePath)))) return deny(r);
  }
  if (["bash", "powershell", "grep", "rg", "glob"].includes(tool)) {
    const r = holdoutAccessProblem(relayRole ? role : "relay", JSON.stringify(args));
    if (r && (relayRole || /\.ai\/[^/\s"']+\/holdout/.test(JSON.stringify(args)))) return deny(r);
  }
  if (tool === "bash" || tool === "powershell") {
    const cmd = String(args.command || "");
    if (/state\.json/.test(cmd) && STATE_WRITE_RE.test(cmd)) return deny("state.json changes only through the relay harness_state tool");
    if (relayRole) {
      const esc = bashConfinementProblem(cmd, cwd);
      if (esc) return deny(`bash write confinement: ${esc}`);
    }
    if (/\bgit\s+(?:-\S+\s+\S+\s+)*push\b/.test(cmd)) {
      if (/(--force\b|--force-with-lease|--mirror|\s-f\b|\s\+\S)/.test(cmd)) return deny("force push is never allowed");
      const st = stateOf(cwd, featureDir);
      if (relayRole && role !== "relay") return deny("git push is not allowed");
      if (st && !["pr", "done"].includes(st.phase)) return deny(`git push is blocked until phase pr (feature is in ${st.phase}); all gates must pass first`);
    }
    if (relayRole && /\bgit\s+commit\b/.test(cmd) && role !== "relay-implementor") return deny(`${role} may not commit`);
  }
  return null;
}