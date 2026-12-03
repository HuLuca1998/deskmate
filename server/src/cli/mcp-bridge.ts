import readline from "node:readline";

/**
 * deskmate mcp-bridge（adr-016 §4）：agent 只会挂 stdio 的 MCP 时用。
 * stdin 一行一条 JSON-RPC，原样 POST 给网关 /mcp/<令牌>，回的写回 stdout；另开一条 GET 把 list_changed 转过来。
 * 端口每次从 runtime.json 现读：app 重启后端口变了也接得上（令牌存在 app 的登记表里，重启照样认）。
 * stdout 只写 JSON-RPC，说明一律写 stderr。
 */
export async function runMcpBridge(
  port: () => number | undefined,
  token: string | undefined,
): Promise<void> {
  if (!token || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) {
    console.error("mcp-bridge: DESKMATE_MCP_TOKEN is missing or malformed.");
    process.exit(2);
  }
  const url = () => {
    const p = port();
    return p ? `http://127.0.0.1:${p}/mcp/${token}` : undefined;
  };
  const write = (msg: unknown) =>
    process.stdout.write(`${JSON.stringify(msg)}\n`);

  void listen(url, write);
  const lines = readline.createInterface({ input: process.stdin });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let id: unknown = null;
    try {
      id = (JSON.parse(line) as { id?: unknown }).id ?? null;
    } catch {
      write({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "parse error" },
      });
      continue;
    }
    const target = url();
    if (!target) {
      if (id !== null)
        write({
          jsonrpc: "2.0",
          id,
          error: { code: -32002, message: "Deskmate is not running" },
        });
      continue;
    }
    try {
      const res = await fetch(target, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: line,
      });
      if (res.status === 202) continue;
      const body: unknown = await res.json();
      for (const m of Array.isArray(body) ? body : [body]) write(m);
    } catch (err) {
      if (id !== null)
        write({
          jsonrpc: "2.0",
          id,
          error: {
            code: -32002,
            message: `Deskmate unreachable: ${err instanceof Error ? err.message : String(err)}`,
          },
        });
    }
  }
  process.exit(0);
}

/** 跟着网关的推送：工具清单变了转一条 list_changed；断了隔一会儿再连 */
async function listen(
  url: () => string | undefined,
  write: (m: unknown) => void,
): Promise<void> {
  for (;;) {
    const target = url();
    if (target) {
      try {
        const res = await fetch(target, {
          headers: { accept: "text/event-stream" },
        });
        if (res.ok && res.body) {
          let buffer = "";
          for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
            buffer += Buffer.from(chunk).toString("utf8");
            const parts = buffer.split("\n\n");
            buffer = parts.pop() ?? "";
            for (const part of parts) {
              const data = part
                .split("\n")
                .filter((l) => l.startsWith("data:"))
                .map((l) => l.slice(5).trimStart())
                .join("\n");
              if (data) {
                try {
                  write(JSON.parse(data));
                } catch {
                  // 坏的一段丢掉
                }
              }
            }
          }
        }
      } catch {
        // 连不上：app 没开或者重启中
      }
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
}
