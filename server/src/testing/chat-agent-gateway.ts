/** 假 agent 经会话挂上的 MCP 网关真调一个工具（「tool <名字> <JSON>」场景，adr-028）。演示数据，不进词条 */

export /** 像真 agent 那样走 streamable HTTP：先列工具找到全名，再调；回结果的 JSON（截短） */
async function callGateway(
  servers: unknown,
  name: string,
  rawArgs: string,
): Promise<string> {
  const server = (Array.isArray(servers) ? servers : []).find(
    (s) => typeof s?.url === "string",
  ) as { url: string; headers?: { name: string; value: string }[] } | undefined;
  if (!server) return "no http mcp server mounted";
  let id = 0;
  const rpc = async (method: string, params: unknown) => {
    const res = await fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...Object.fromEntries(
          (server.headers ?? []).map((h) => [h.name, h.value]),
        ),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }),
    });
    return (await res.json()) as {
      result?: Record<string, unknown>;
      error?: unknown;
    };
  };
  const listed = await rpc("tools/list", {});
  const tools = (listed.result?.tools ?? []) as {
    name: string;
    annotations?: unknown;
  }[];
  const tool = tools.find((t) => t.name === name || t.name.endsWith(name));
  if (!tool) return `not listed (have: ${tools.map((t) => t.name).join(",")})`;
  const called = await rpc("tools/call", {
    name: tool.name,
    arguments: JSON.parse(rawArgs || "{}"),
  });
  return JSON.stringify({
    tool: tool.name,
    annotations: tool.annotations,
    ...called,
  }).slice(0, 1500);
}
