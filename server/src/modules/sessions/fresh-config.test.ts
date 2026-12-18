import assert from "node:assert/strict";
import { test } from "node:test";
import { setup, until } from "./harness.test.ts";

/** 旧对话选得到新模型：没连着进程时配置项的选项照模型表（chat/catalog.ts 的 freshConfig），走真的会话服务 */

test("没连着进程的对话：配置项的选项换成模型表里最新的，选了新的记下来；连着时照 agent 报的", async () => {
  const { projects, sessions, agents } = setup(
    undefined,
    undefined,
    undefined,
    {
      chosenFor: () => ({}),
      observe: () => {},
      icon: () => undefined,
      // 模型表比这个对话的进程当初报的新：多了一档 plan
      catalogOf: () => ({
        fetchedAt: 1,
        options: [
          {
            id: "mode",
            name: "Mode",
            category: "mode",
            value: "ask",
            choices: ["ask", "auto", "plan"].map((value) => ({
              value,
              name: value,
            })),
          },
        ],
        efforts: [],
      }),
    },
  );
  const p = await projects.add();
  const meta = await sessions.create(p?.id ?? "", "codex");
  await until(() => sessions.list()[0]?.status === "ready");
  const modes = () => sessions.list()[0]?.config.find((o) => o.id === "mode");
  const values = () => modes()?.choices.map((c) => c.value);
  // 进程连着：就是 agent 刚报的那份
  assert.equal(values()?.includes("plan"), false);
  await sessions.update(meta.id, { config: { id: "mode", value: "auto" } });
  agents.killAll();
  await until(() => sessions.list()[0]?.status === "idle");
  // 进程没了：选项照模型表，主人选过的值不动
  assert.deepEqual(values(), ["ask", "auto", "plan"]);
  assert.equal(modes()?.value, "auto");
  // 新出的那一档现在选得了，记进 chosen 等进程起来再设
  await sessions.update(meta.id, { config: { id: "mode", value: "plan" } });
  assert.equal(modes()?.value, "plan");
  assert.equal(sessions.raw(meta.id)?.chosen.mode, "plan");
  await assert.rejects(
    sessions.update(meta.id, { config: { id: "mode", value: "yolo" } }),
    /invalid/,
  );
  sessions.shutdown();
});
