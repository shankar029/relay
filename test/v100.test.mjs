import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { guardDecision } from "../lib/copilot.mjs";

test("root session without RELAY_ROLE is treated as orchestrator when a Relay feature is present", () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "relay-app-"));
  const call = (env) => guardDecision({ cwd: d, toolName: "create", toolArgs: { path: "src/x.js" } }, env);
  assert.equal(call({}), null); // no feature: universal rules only
  fs.mkdirSync(path.join(d, ".ai", "f"), { recursive: true });
  fs.writeFileSync(path.join(d, ".ai", "f", "state.json"), "{}");
  assert.equal(call({ RELAY_SLUG: "f" })?.permissionDecision, "deny"); // orchestrator may not write source
  assert.equal(call({ RELAY_CHILD: "1", RELAY_SLUG: "f" }), null); // unnamed child: not inferred
  assert.equal(call({ RELAY_CHILD: "1", RELAY_ROLE: "relay-implementor", RELAY_SLUG: "f" }), null);
});