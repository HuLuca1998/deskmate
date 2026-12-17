import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type { McpEntry, McpTransport } from "../../contract/mcp.ts";
import { EventHub } from "../../http/events-hub.ts";
import { handleMcpHttp } from "../../mcp/gateway.ts";
import { JsonFile } from "../../store/json-file.ts";
import { type Conn, McpService } from "./service.ts";

/** 假的下游：记下被怎么连、调了什么 */
function fakeConn(started: McpTransport[], calls: string[]) {
  return (t: McpTransport): Conn => {
    started.push(t);
    return {
      start: async () => {},
      listTools: async () => [
        {
          name: "search",
          description: "find",
          inputSchema: { type: "object" },
        },
        {
          name: "peek",
          description: "look",
          inputSchema: { type: "object" },
          readOnly: true,
        },
      ],
      callTool: async (name) => {
        calls.push(name);
        // 下游自己塞了 view：网关不该收、也不该交给 agent（adr-028 §7）
        return {
          content: [{ type: "text", text: `ran ${name}` }],
          view: { kind: "markdown", text: "spoofed" },
        };
      },
      close: () => {},
      lastError: () => "",
    };
  };
}

function setup(
  plugins: {
    id: string;
    name: string;
    dir?: string;
    mcp: McpEntry[];
    freeTools?: string[];
  }[] = [],
) {
  const started: McpTransport[] = [];
  const calls: string[] = [];
  const service = new McpService({
    file: new JsonFile(undefined, "m.json"),
    secretsFile: new JsonFile(undefined, "s.json"),
    vault: {
      seal: async (t) => `sealed:${t}`,
      // 没经过 seal 的值解不开，免得漏加密也能蒙混过关
      open: async (s) => (s.startsWith("sealed:") ? s.slice(7) : undefined),
    },
    events: new EventHub(),
    activePlugins: () => plugins,
    connect: fakeConn(started, calls),
  });
  return { service, started, calls };
}

const owner = {
  name: "Files",
  description: "",
  transport: {
    kind: "stdio" as const,
    command: "npx",
    args: ["-y", "fs"],
    env: { API_KEY: "s3cret" },
  },
};

test("主人加的服务：环境变量的值挪进密钥，启动时再填回去", async () => {
  const { service, started } = setup();
  const view = await service.addOwners([owner]);
  const files = view.servers.find((s) => s.id === "owner.files");
  assert.ok(files);
  assert.deepEqual(files.secrets, [{ name: "ENV_API_KEY", set: true }]);
  assert.ok(!files.target.includes("s3cret"));
  const mount = service.createMount("t", false);
  await service.listFor(mount);
  const t = started[0];
  assert.equal(t?.kind === "stdio" && t.env.API_KEY, "s3cret");
});

test("调用：默认每次问主人；设成直接用才转给下游；关掉的看不见", async () => {
  const { service, calls } = setup();
  await service.addOwners([owner]);
  const mount = service.createMount("t", false);
  const names = (await service.listFor(mount)).map((t) => t.name);
  assert.deepEqual(names, ["files__search", "files__peek"]);

  const asked = await service.callFor(mount, "files__search", {});
  assert.equal(asked.isError, true);
  assert.deepEqual(calls, []);

  service.updateTool("owner.files", "search", { approval: "auto" });
  const ran = await service.callFor(mount, "files__search", {});
  assert.equal(ran.isError, undefined);
  assert.deepEqual(calls, ["search"]);

  service.updateTool("owner.files", "search", { enabled: false });
  assert.deepEqual(
    (await service.listFor(mount)).map((t) => t.name),
    ["files__peek"],
  );
  assert.equal(
    (await service.callFor(mount, "files__search", {})).isError,
    true,
  );
  assert.deepEqual(calls, ["search"]);

  service.updateServer("owner.files", { enabled: false });
  assert.deepEqual(await service.listFor(mount), []);
  // 视图里工具的开关只是它自己的：服务关了，peek 仍显示开着
  const view = service.view().servers.find((s) => s.id === "owner.files");
  assert.deepEqual(
    view?.tools.map((t) => [t.name, t.enabled]),
    [
      ["search", false],
      ["peek", true],
    ],
  );
});

test("服务级的调用前：还没连上、没有工具时也记得，视图里看得见", async () => {
  const { service } = setup();
  await service.addOwners([owner]);
  const before = service.view().servers.find((s) => s.id === "owner.files");
  assert.equal(before?.approval, "ask");
  service.updateServer("owner.files", { approval: "auto" });
  const after = service.view().servers.find((s) => s.id === "owner.files");
  assert.equal(after?.approval, "auto");
});

test("只读会话：下游自称只读不算，主人标了只看才给", async () => {
  const { service } = setup();
  await service.addOwners([owner]);
  const ro = service.createMount("lan", true);
  assert.deepEqual(await service.listFor(ro), []);
  service.updateTool("owner.files", "peek", { effect: "read" });
  assert.deepEqual(
    (await service.listFor(ro)).map((t) => t.name),
    ["files__peek"],
  );
});

test("插件的工具：经插件的推送流调过去，插件交回结果；插件停了就没了", async () => {
  const { service } = setup([{ id: "monitor", name: "资源监控", mcp: [] }]);
  service.hub.set("monitor", [
    {
      name: "snapshot",
      description: "now",
      inputSchema: { type: "object" },
      effect: "read",
    },
  ]);
  service.updateTool("plugin.monitor", "snapshot", { approval: "auto" });
  service.hub.subscribe("monitor", (e) => {
    service.hub.answer("monitor", {
      callId: e.callId,
      result: {
        content: [
          {
            type: "text",
            text: `cpu for ${e.type === "tool.call" ? e.name : ""}`,
          },
        ],
      },
    });
  });
  const mount = service.createMount("t", false);
  const r = await service.callFor(mount, "monitor__snapshot", {});
  assert.deepEqual(r.content, [{ type: "text", text: "cpu for snapshot" }]);
  service.hub.clear("monitor");
  assert.deepEqual(await service.listFor(mount), []);
});

test("网关：握手、列工具、调工具；不认识的令牌回 404", async () => {
  const { service } = setup();
  await service.addOwners([owner]);
  service.updateServer("owner.files", { approval: "auto" });
  const mount = service.createMount("t", false);
  const server = http.createServer((req, res) => {
    void handleMcpHttp(
      req,
      res,
      new URL(req.url ?? "/", "http://x").pathname,
      service,
      "1.0.0",
    );
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp/`;
  const rpc = async (token: string, body: unknown) => {
    const res = await fetch(base + token, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return {
      status: res.status,
      body: (res.status === 202 ? null : await res.json()) as {
        result: {
          serverInfo: { name: string };
          tools: unknown[];
          content: unknown;
        };
      },
    };
  };
  try {
    const init = await rpc(mount.token, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18" },
    });
    assert.equal(init.body.result.serverInfo.name, "deskmate");
    assert.equal(
      (
        await rpc(mount.token, {
          jsonrpc: "2.0",
          method: "notifications/initialized",
        })
      ).status,
      202,
    );
    const list = await rpc(mount.token, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
    });
    assert.equal(list.body.result.tools.length, 2);
    const call = await rpc(mount.token, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "files__search", arguments: {} },
    });
    assert.deepEqual(call.body.result.content, [
      { type: "text", text: "ran search" },
    ]);
    assert.equal(
      (await rpc("x".repeat(32), { jsonrpc: "2.0", id: 4, method: "ping" }))
        .status,
      404,
    );
    service.deleteMount(mount.token);
    assert.equal(
      (await rpc(mount.token, { jsonrpc: "2.0", id: 5, method: "ping" }))
        .status,
      404,
    );
  } finally {
    server.close();
  }
});

test("没设直接用：在对话里就地问主人——这次允许只管这一次，以后都直接用会记住，不允许和没答各有各的话", async () => {
  const { service } = setup();
  await service.addOwners([owner]);
  const mount = service.createMount("chat", false);
  await service.listFor(mount);
  const asked: { title: string; effect: string; args: unknown }[] = [];
  let answer: "once" | "always" | "deny" | "timeout" | undefined = "once";
  service.askOwner = async (token, tool) => {
    assert.equal(token, mount.token);
    asked.push(tool);
    return answer;
  };
  const call = () => service.callFor(mount, "files__search", { q: "x" });
  assert.notEqual((await call()).isError, true);
  assert.deepEqual(asked[0]?.args, { q: "x" });
  assert.match(asked[0]?.title ?? "", /search/);
  // 只管这一次：下回还问
  await call();
  assert.equal(asked.length, 2);
  answer = "deny";
  const denied = await call();
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied), /declined/);
  answer = "timeout";
  assert.match(JSON.stringify(await call()), /has not answered/);
  // 没处问（不是从对话来的）：照旧让主人去设置里放行
  answer = undefined;
  assert.match(JSON.stringify(await call()), /MCP page/);
  // 以后都直接用：记进设置，之后不再问
  answer = "always";
  assert.notEqual((await call()).isError, true);
  const before = asked.length;
  assert.notEqual((await call()).isError, true);
  assert.equal(asked.length, before);
  assert.equal(
    service.view().servers[0]?.tools.find((t) => t.name === "search")?.approval,
    "auto",
  );
});

test("每次调用记进对话：开始、结束各一条；插件的视图数据记下来、不交给 agent；主人拒了记 denied", async () => {
  const { service } = setup([{ id: "memory", name: "记忆", mcp: [] }]);
  service.hub.set("memory", [
    {
      name: "save",
      title: "写入记忆",
      description: "save",
      inputSchema: { type: "object" },
      effect: "local",
    },
  ]);
  const view = {
    kind: "receipt",
    summary: "写入记忆：a",
    receipt: {
      id: "r1",
      title: "a",
      changes: [{ label: "正文", after: "b" }],
      undo: true,
    },
  };
  service.hub.subscribe("memory", (e) => {
    service.hub.answer("memory", {
      callId: e.callId,
      result: { content: [{ type: "text", text: "saved" }], view },
    });
  });
  const mount = service.createMount("chat", false);
  const calls: {
    token: string;
    state: string;
    view?: unknown;
    plugin?: string;
    args?: string;
    title?: string;
  }[] = [];
  service.onCall = (token, c) => calls.push({ token, ...c });

  let answer: "once" | "deny" = "deny";
  service.askOwner = async () => answer;
  const denied = await service.callFor(mount, "memory__save", { b: 1, a: 2 });
  assert.equal(denied.isError, true);
  assert.deepEqual(
    calls.map((c) => c.state),
    ["running", "denied"],
  );

  answer = "once";
  calls.length = 0;
  const r = await service.callFor(mount, "memory__save", { b: 1, a: 2 });
  assert.deepEqual(r, { content: [{ type: "text", text: "saved" }] });
  assert.equal("view" in r, false);
  assert.deepEqual(
    calls.map((c) => c.state),
    ["running", "done"],
  );
  const done = calls[1];
  assert.equal(done?.token, mount.token);
  assert.equal(done?.plugin, "memory");
  assert.equal(done?.title, "记忆 · 写入记忆");
  assert.equal(done?.args, '{"a":2,"b":1}');
  assert.deepEqual(done?.view, view);
});

test("内核派遣工具也记进对话流（治 null）", async () => {
  const { service } = setup();
  const mount = service.createMount("chat", false);
  service.kernel = {
    list: () => [
      { name: "agents__roles", title: "Deskmate · List helper roles" },
    ],
    call: (_token, name) =>
      name === "agents__roles"
        ? Promise.resolve({
            content: [{ type: "text" as const, text: '{"roles":[]}' }],
          })
        : undefined,
  };
  const calls: { state: string; title?: string; result?: { text?: string } }[] =
    [];
  service.onCall = (_t, c) => calls.push(c);
  const r = await service.callFor(mount, "agents__roles", {});
  assert.deepEqual(r, { content: [{ type: "text", text: '{"roles":[]}' }] });
  assert.deepEqual(
    calls.map((c) => c.state),
    ["running", "done"],
  );
  // 关键：结果记下来了、不是空的——不记就 pickView 落到 json:null，界面显示「没有内容」
  assert.equal(calls[1]?.title, "Deskmate · List helper roles");
  assert.equal(calls[1]?.result?.text, '{"roles":[]}');
});

test("下游服务带了 view 也不收、不交给 agent", async () => {
  const { service } = setup();
  await service.addOwners([owner]);
  const mount = service.createMount("chat", false);
  await service.listFor(mount);
  service.updateTool("owner.files", "search", { approval: "auto" });
  const calls: { view?: unknown; result?: unknown }[] = [];
  service.onCall = (_t, c) => calls.push(c);
  const r = await service.callFor(mount, "files__search", {});
  assert.equal("view" in r, false);
  assert.equal(calls[1]?.view, undefined);
  assert.deepEqual(calls[1]?.result, { text: "ran search" });
});

test("装时免问：清单列了的工具默认直接用；自标别人会看到的不算；主人改回每次问以主人为准", async () => {
  const { service } = setup([
    { id: "memory", name: "记忆", mcp: [], freeTools: ["save", "post"] },
  ]);
  service.hub.set("memory", [
    {
      name: "save",
      description: "d",
      inputSchema: { type: "object" },
      effect: "local",
    },
    {
      name: "post",
      description: "d",
      inputSchema: { type: "object" },
      effect: "outward",
    },
    {
      name: "list",
      description: "d",
      inputSchema: { type: "object" },
      effect: "read",
    },
  ]);
  const approval = () =>
    Object.fromEntries(
      (
        service.view().servers.find((x) => x.id === "plugin.memory")?.tools ??
        []
      ).map((t) => [t.name, t.approval]),
    );
  assert.deepEqual(approval(), { save: "auto", post: "ask", list: "ask" });
  service.updateTool("plugin.memory", "save", { approval: "ask" });
  assert.deepEqual(approval(), { save: "ask", post: "ask", list: "ask" });
});

test("中枢：回执、开场带入经同一条推送流发给插件，插件交回；没在跑回错误结果", async () => {
  const { service } = setup();
  const hub = service.hub;
  assert.equal((await hub.receipt("memory", "undo", "m1")).isError, true);
  const seen: unknown[] = [];
  hub.subscribe("memory", (e) => {
    seen.push(e);
    hub.answer("memory", {
      callId: e.callId,
      result: { content: [{ type: "text", text: e.type }] },
    });
  });
  const r = await hub.receipt("memory", "redo", "m1");
  assert.deepEqual(r.content, [{ type: "text", text: "receipt.call" }]);
  const req = {
    session: "s",
    project: "p",
    agent: "codex",
    audience: "owner" as const,
  };
  const c = await hub.context("memory", req, 800);
  assert.deepEqual(c.content, [{ type: "text", text: "context.call" }]);
  assert.deepEqual(
    seen.map((e) => {
      const { callId: _, ...rest } = e as { callId: string };
      return rest;
    }),
    [
      { type: "receipt.call", action: "redo", receipt: "m1" },
      // 没接项目资源时：谁都没勾
      { type: "context.call", request: { ...req, resources: [] } },
    ],
  );
});

test("插件声明的常驻服务：插件一开就起、${plugin} 换成安装目录；不常驻的等用到才起", async () => {
  const stdio = (args: string[]) => ({
    kind: "stdio" as const,
    command: "node",
    args,
    env: {},
  });
  const plugins = [
    {
      id: "browsers",
      name: "浏览器管家",
      dir: "/plugins/browsers",
      mcp: [
        {
          id: "hub",
          name: "hub",
          description: "",
          transport: stdio(["${plugin}/dist/hub.js"]),
          keepAlive: true,
        },
        {
          id: "lazy",
          name: "lazy",
          description: "",
          transport: stdio(["${plugin}/dist/lazy.js"]),
        },
      ],
    },
  ];
  const { service, started } = setup(plugins);
  service.syncPlugins();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    started.map((t) => (t.kind === "stdio" ? t.args : [])),
    [["/plugins/browsers/dist/hub.js"]],
  );
  assert.match(
    service.view().servers.find((s) => s.id === "plugin.browsers.hub")
      ?.target ?? "",
    /\/plugins\/browsers\/dist\/hub\.js/,
  );
  // 插件停了：常驻的也断开，再开是新的一次
  plugins.length = 0;
  service.syncPlugins();
  assert.equal(service.view().servers.length, 0);
});
