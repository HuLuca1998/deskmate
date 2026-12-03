import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import {
  DEV_PORT_RANGE,
  PROD_PORT_RANGE,
  parsePort,
  resolveRuntimeMode,
} from "./runtime-mode.ts";

test("parsePort：只认 0 或 1024–65535，其余非法值忽略", () => {
  assert.equal(parsePort("0"), 0);
  assert.equal(parsePort("47900"), 47900);
  assert.equal(parsePort("65535"), 65535);
  assert.equal(parsePort("80"), undefined);
  assert.equal(parsePort("70000"), undefined);
  assert.equal(parsePort("-1"), undefined);
  assert.equal(parsePort("abc"), undefined);
  assert.equal(parsePort(""), undefined);
});

test("开发态默认与正式版彻底隔离：独立数据目录、独立 userData、独立端口段、默认不开灵动岛与 Discord", () => {
  const mode = resolveRuntimeMode({
    argv: ["electron", "."],
    env: {},
    packaged: false,
    homedir: "/Users/alice",
    tmpdir: "/tmp",
    pid: 1234,
  });
  assert.equal(mode.kind, "dev");
  assert.equal(mode.homeDir, path.resolve("/Users/alice/.deskmate-dev"));
  assert.equal(
    mode.userDataDir,
    path.resolve("/Users/alice/.deskmate-dev/electron-user-data"),
  );
  assert.deepEqual(mode.portPlan, { kind: "range", ...DEV_PORT_RANGE });
  assert.equal(mode.allowIsland, false);
  assert.equal(mode.allowDiscord, false);
  assert.equal(mode.migrateLegacy, false);
  assert.equal(mode.skipSingleInstanceLock, false);
  assert.equal(mode.windowTitle, "Deskmate (Dev)");
});

test("开发态显式传 --island、--discord、--port、DESKMATE_HOME 时按指定生效", () => {
  const mode = resolveRuntimeMode({
    argv: ["electron", ".", "--island", "--discord", "--port=48123"],
    env: { DESKMATE_HOME: "~/custom-dev" },
    packaged: false,
    homedir: "/Users/alice",
  });
  assert.equal(mode.homeDir, path.resolve("/Users/alice/custom-dev"));
  assert.equal(
    mode.userDataDir,
    path.resolve("/Users/alice/custom-dev/electron-user-data"),
  );
  assert.deepEqual(mode.portPlan, { kind: "exact", port: 48123 });
  assert.equal(mode.allowIsland, true);
  assert.equal(mode.allowDiscord, true);
});

test("正式打包版使用 ~/.deskmate 与 47800–47809 端口段，启用灵动岛与 Discord", () => {
  const mode = resolveRuntimeMode({
    argv: ["Deskmate"],
    env: {},
    packaged: true,
    homedir: "/Users/alice",
  });
  assert.equal(mode.kind, "packaged");
  assert.equal(mode.homeDir, path.resolve("/Users/alice/.deskmate"));
  assert.equal(mode.userDataDir, undefined);
  assert.deepEqual(mode.portPlan, { kind: "range", ...PROD_PORT_RANGE });
  assert.equal(mode.allowIsland, true);
  assert.equal(mode.allowDiscord, true);
  assert.equal(mode.migrateLegacy, true);
  assert.equal(mode.windowTitle, "Deskmate");
});

test("自查态（--shots）不落盘数据目录、临时 userData、跳过单实例锁、随机端口 0", () => {
  const mode = resolveRuntimeMode({
    argv: ["electron", ".", "--shots=/tmp/out"],
    env: { DESKMATE_HOME: "/Users/alice/.deskmate" },
    packaged: false,
    homedir: "/Users/alice",
    tmpdir: "/tmp",
    pid: 9999,
  });
  assert.equal(mode.kind, "shots");
  assert.equal(mode.homeDir, undefined);
  assert.equal(mode.userDataDir, path.join("/tmp", "deskmate-shots-9999"));
  assert.deepEqual(mode.portPlan, { kind: "exact", port: 0 });
  assert.equal(mode.allowIsland, true);
  assert.equal(mode.allowDiscord, false);
  assert.equal(mode.skipSingleInstanceLock, true);
});
