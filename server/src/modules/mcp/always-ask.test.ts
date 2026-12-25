import assert from "node:assert/strict";
import test from "node:test";
import { EventHub } from "../../http/events-hub.ts";
import type { ToolAsk } from "../../mcp/approve.ts";
import { JsonFile } from "../../store/json-file.ts";
import { McpService } from "./service.ts";

/** 插件接口 2.3：清单 alwaysAsk（adr-032 §3.1）和工具调用带上项目资源（§4） */
function setup() {
  const service = new McpService({
    file: new JsonFile(undefined, "m.json"),
    secretsFile: new JsonFile(undefined, "s.json"),
    vault: { seal: async (t) => t, open: async (s) => s },
    events: new EventHub(),
    activePlugins: () => [
      { id: "infra", name: "服务器与数据", mcp: [], alwaysAsk: ["exec"] },
    ],
  });
  service.hub.set("infra", [
    {
      name: "exec",
      description: "d",
      inputSchema: { type: "object" },
      effect: "outward",
    },
    {
      name: "peek",
      description: "d",
      inputSchema: { type: "object" },
      effect: "read",
    },
  ]);
  const seen: unknown[] = [];
  service.hub.subscribe("infra", (e) => {
    seen.push(e);
    service.hub.answer("infra", {
      callId: e.callId,
      result: { content: [{ type: "text", text: "ok" }] },
    });
  });
  return { service, seen };
}

const tool = (s: McpService, name: string) =>
  s
    .view()
    .servers.find((x) => x.id === "plugin.infra")
    ?.tools.find((t) => t.name === name);

test("alwaysAsk：服务设成直接用也照样问；单个工具设不成直接用；视图标 locked", () => {
  const { service } = setup();
  service.updateServer("plugin.infra", { approval: "auto" });
  assert.equal(tool(service, "exec")?.approval, "ask");
  assert.equal(tool(service, "exec")?.locked, true);
  assert.equal(tool(service, "peek")?.approval, "auto");
  assert.equal(tool(service, "peek")?.locked, undefined);
  assert.throws(() =>
    service.updateTool("plugin.infra", "exec", { approval: "auto" }),
  );
  // 改回每次问照样可以
  service.updateTool("plugin.infra", "exec", { approval: "ask" });
});

test("alwaysAsk：卡片不给总是允许；就算答了 always 也只算这一次", async () => {
  const { service } = setup();
  const mount = service.createMount("chat", false);
  const asked: ToolAsk[] = [];
  service.askOwner = async (_token, t) => {
    asked.push(t);
    return "always";
  };
  assert.notEqual(
    (await service.callFor(mount, "infra__exec", {})).isError,
    true,
  );
  assert.equal(asked[0]?.noAlways, true);
  assert.notEqual(
    (await service.callFor(mount, "infra__exec", {})).isError,
    true,
  );
  assert.equal(asked.length, 2, "第二次还问");
  assert.equal(tool(service, "exec")?.approval, "ask");
});

test("工具调用的 origin 带上本项目勾了的资源", async () => {
  const { service, seen } = setup();
  service.hub.resourcesOf = (plugin, project) =>
    plugin === "infra" && project === "p1" ? ["db-1"] : [];
  service.updateServer("plugin.infra", { approval: "auto" });
  const mount = service.createMount("chat", false);
  service.origin = () => ({ session: "s", project: "p1", audience: "owner" });
  await service.callFor(mount, "infra__peek", {});
  service.origin = () => ({ session: "s", project: "p2", audience: "owner" });
  await service.callFor(mount, "infra__peek", {});
  const res = seen.map(
    (e) => (e as { origin?: { resources?: string[] } }).origin?.resources,
  );
  assert.deepEqual(res, [["db-1"], []]);
});

test("忘掉一个插件：它名下的「直接用」和设置都清掉，同名的再装上回到每次问；别的插件、名字只是前缀相同的不动", () => {
  const { service } = setup();
  service.updateTool("plugin.infra", "peek", { approval: "auto" });
  assert.equal(tool(service, "peek")?.approval, "auto");
  // 名字以它开头的另一个插件不算它的
  service.hub.set("infrared", [
    {
      name: "x",
      description: "d",
      inputSchema: { type: "object" },
      effect: "read",
    },
  ]);
  service.forgetPlugin("infrared");
  assert.equal(tool(service, "peek")?.approval, "auto", "别的插件不动");
  service.forgetPlugin("infra");
  assert.equal(tool(service, "peek")?.approval, "ask", "回到默认的每次问");
});
