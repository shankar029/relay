// Minimal dependency-free MCP server over stdio (newline-delimited JSON-RPC 2.0).
// tools: [{ name, description, inputSchema, handler(args) -> string | Promise<string> }]
export function createMcpServer({ name, version, tools }) {
  const byName = new Map(tools.map((t) => [t.name, t]));
  const ok = (id, result) => ({ jsonrpc: "2.0", id, result });
  const err = (id, code, message) => ({ jsonrpc: "2.0", id, error: { code, message } });

  async function handle(msg) {
    const { id, method, params } = msg;
    if (id === undefined) return null; // notification
    switch (method) {
      case "initialize":
        return ok(id, { protocolVersion: params?.protocolVersion || "2024-11-05", capabilities: { tools: {} }, serverInfo: { name, version } });
      case "ping":
        return ok(id, {});
      case "tools/list":
        return ok(id, { tools: tools.map(({ name: n, description, inputSchema }) => ({ name: n, description, inputSchema })) });
      case "tools/call": {
        const t = byName.get(params?.name);
        if (!t) return err(id, -32602, `unknown tool ${params?.name}`);
        try {
          const out = await t.handler(params.arguments || {});
          const isError = typeof out === "string" && /^error:/i.test(out);
          return ok(id, { content: [{ type: "text", text: String(out) }], ...(isError ? { isError: true } : {}) });
        } catch (e) {
          return ok(id, { content: [{ type: "text", text: `error: ${e?.message || e}` }], isError: true });
        }
      }
      default:
        return err(id, -32601, `method not found: ${method}`);
    }
  }

  function serve(input = process.stdin, output = process.stdout) {
    let buf = "";
    input.setEncoding("utf8");
    let chain = Promise.resolve();
    input.on("data", (d) => {
      buf += d;
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const l of lines) {
        if (!l.trim()) continue;
        let msg;
        try { msg = JSON.parse(l); } catch { output.write(JSON.stringify(err(null, -32700, "parse error")) + "\n"); continue; }
        chain = chain.then(async () => { const r = await handle(msg); if (r) output.write(JSON.stringify(r) + "\n"); });
      }
    });
  }
  return { handle, serve };
}
