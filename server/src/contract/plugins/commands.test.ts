import assert from "node:assert/strict";
import { test } from "node:test";
import { readDuration } from "./commands.ts";
import { readManifest } from "./manifest.ts";

/** 插件接口 3.0 清单里的命令那一块（adr-034 §2）：工具、触发器、命令超时 */

/** 一个有固定样式组件、有页面组件的清单 */
const good = {
  id: "lyrics",
  name: "歌词",
  description: "逐字歌词",
  version: "0.1.0",
  engines: { deskmate: "^3.0" },
  main: "dist/main.js",
  ui: "dist/ui/",
  permissions: {},
  contributes: {
    widgets: [
      { id: "two-lines", title: "两行", description: "d", sizes: [[4, 2]] },
      {
        id: "cover",
        title: "封面",
        description: "d",
        sizes: [[2, 2]],
        page: "cover.html",
      },
    ],
  },
};

const tool = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  description: "d",
  inputSchema: { type: "object" },
  effect: "read",
  ...extra,
});

test("时长：数字带 ms/s/m/h，最长一天，别的不认", () => {
  assert.equal(readDuration("1s"), 1000);
  assert.equal(readDuration("6h"), 6 * 3600_000);
  assert.equal(readDuration("24h"), 24 * 3600_000);
  for (const bad of ["1d", "", "-1s", "1.5s", "25h", "0s", null, 1500])
    assert.equal(readDuration(bad), undefined, String(bad));
});

test("3.0 工具写在清单里：要有 main、和 permissions.tools 对得上、名字不重", () => {
  const base = {
    id: "sample",
    name: "sample",
    description: "d",
    version: "1.0.0",
    engines: { deskmate: "^3.0" },
    permissions: { tools: true },
    tools: [tool("peek", { command: "files.peek" })],
  };
  const errors = (r: ReturnType<typeof readManifest>) => (r.ok ? [] : r.errors);
  assert.deepEqual(errors(readManifest(base)), ["tools", "permissions.tools"]);
  const ok = readManifest({ ...base, main: "main.js" });
  assert.ok(ok.ok);
  assert.deepEqual(ok.manifest.tools, [
    {
      name: "peek",
      description: "d",
      inputSchema: { type: "object" },
      effect: "read",
      command: "files.peek",
    },
  ]);
  // 不写 command 就跑同名命令
  const same = readManifest({ ...base, main: "m.js", tools: [tool("peek")] });
  assert.ok(same.ok);
  assert.equal(same.manifest.tools[0]?.command, "peek");
  // 有工具没写权限、写了权限没工具、名字重了
  assert.deepEqual(
    errors(readManifest({ ...base, main: "m.js", permissions: {} })),
    ["permissions.tools"],
  );
  assert.deepEqual(
    errors(readManifest({ ...base, main: "m.js", tools: undefined })),
    ["permissions.tools"],
  );
  assert.deepEqual(
    errors(
      readManifest({ ...base, main: "m.js", tools: [tool("a"), tool("a")] }),
    ),
    ["tools.1"],
  );
});

test("3.0 触发器和命令超时：visible 只认固定样式组件；没人看时定时最短 1 分钟", () => {
  const parse = (extra: Record<string, unknown>) => {
    const r = readManifest({ ...good, ...extra });
    return r.ok ? r.manifest : r.errors;
  };
  const ok = parse({
    on: [
      { command: "tick", visible: "two-lines", every: "1s" },
      { command: "song", media: true },
      { command: "prune", every: "6h" },
      { command: "scan", paths: ["~/.agent-browser"], visible: ["two-lines"] },
      { command: "apply", settings: true },
      { command: "forget", chatDeleted: true },
    ],
    commands: { scan: { timeout: 120 } },
  });
  assert.ok(!Array.isArray(ok));
  assert.deepEqual(ok.triggers, [
    { command: "tick", visible: ["two-lines"], everyMs: 1000 },
    { command: "song", media: true },
    { command: "prune", everyMs: 6 * 3600_000 },
    { command: "scan", visible: ["two-lines"], paths: ["~/.agent-browser"] },
    { command: "apply", settings: true },
    { command: "forget", chatDeleted: true },
  ]);
  assert.deepEqual(ok.timeouts, { scan: 120 });
  for (const [on, field] of [
    [[{ command: "tick", visible: "cover" }], "on.0"], // 页面组件不行
    [[{ command: "tick", every: "30s" }], "on.0"], // 没人看最短 1 分钟
    [[{ command: "tick" }], "on.0"], // 什么事都没写
    [[{ command: "tick", chatDeleted: "yes" }], "on.0"],
    [[{ command: "tick", paths: ["rel/path"] }], "on.0"],
    [[{ command: "Bad Name", every: "1h" }], "on.0"],
  ] as const)
    assert.deepEqual(parse({ on }), [field]);
  assert.deepEqual(parse({ commands: { scan: { timeout: 601 } } }), [
    "commands.scan",
  ]);
  assert.deepEqual(
    parse({ main: undefined, on: [{ command: "a", every: "1h" }] }),
    ["on"],
  );
});
