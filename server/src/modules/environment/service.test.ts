import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ApiError } from "../../contract/api/errors.ts";
import { EnvironmentService } from "./service.ts";

/**
 * 一台假的电脑：两个 nvm 版本各装了一份 codex-acp（一份在 PATH 里），
 * Deskmate 自己的目录里也装了一份 codex（npm 包）。
 */
function machine(fetcher?: (url: string) => Promise<Response>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dm-env-"));
  const nvm = (v: string) => path.join(root, ".nvm", "versions", "node", v);
  const tools = path.join(root, ".deskmate", "tools");
  const npmPkg = (
    prefix: string,
    pkg: string,
    bin: string,
    version: string,
  ) => {
    const dir = path.join(prefix, "lib", "node_modules", pkg);
    fs.mkdirSync(path.join(dir, "dist"), { recursive: true });
    fs.writeFileSync(
      path.join(dir, "package.json"),
      JSON.stringify({ version }),
    );
    fs.writeFileSync(
      path.join(dir, "dist", "index.js"),
      "#!/usr/bin/env node\n",
      { mode: 0o755 },
    );
    fs.mkdirSync(path.join(prefix, "bin"), { recursive: true });
    fs.symlinkSync(
      path.join(dir, "dist", "index.js"),
      path.join(prefix, "bin", bin),
    );
  };
  npmPkg(
    nvm("v25.0.0"),
    "@agentclientprotocol/codex-acp",
    "codex-acp",
    "2.13.0",
  );
  npmPkg(
    nvm("v22.0.0"),
    "@agentclientprotocol/codex-acp",
    "codex-acp",
    "1.1.7",
  );
  npmPkg(path.join(tools, "npm"), "@openai/codex", "codex", "0.170.0");
  const published: unknown[] = [];
  let stored: unknown = null;
  const svc = new EnvironmentService({
    home: root,
    tools,
    store: { read: () => stored, write: (v) => (stored = v) },
    events: { publish: (_t, v) => published.push(v) },
    fetch: fetcher ?? (() => Promise.reject(new Error("offline"))),
    arch: "arm64",
    shell: "/bin/zsh",
    openInTerminal: async () => {},
    // 主人的 shell 里只有 v25 那一版在 PATH 上
    readShell: async () => ({ PATH: `${nvm("v25.0.0")}/bin:/usr/bin` }),
    known: [`${nvm("v25.0.0")}/bin`, `${nvm("v22.0.0")}/bin`],
  });
  return { root, nvm, tools, svc, published, stored: () => stored };
}

const tool = (svc: EnvironmentService, id: string) =>
  svc.view().tools.find((t) => t.id === id);

test("环境：找全每一份，自动用 PATH 里那份；版本从 package.json 读", async () => {
  const m = machine();
  await m.svc.refresh(false);
  const acp = tool(m.svc, "codexAcp");
  assert.equal(acp?.copies.length, 2);
  assert.deepEqual(
    acp?.copies.map((c) => [c.source, c.version, c.onPath]),
    [
      ["npm", "2.13.0", true],
      ["npm", "1.1.7", false],
    ],
  );
  assert.equal(acp?.active, acp?.copies[0]?.real);
  assert.equal(
    tool(m.svc, "codex")?.copies[0]?.source,
    "deskmate",
    "工具目录排在 PATH 最后，也找得到",
  );
  assert.ok(m.published.length > 0, "状态变了要推");
});

test("环境：固定用某一份，起进程用它、它那个前缀的 bin 排 PATH 最前；那份没了退回自动", async () => {
  const m = machine();
  await m.svc.refresh(false);
  const old = tool(m.svc, "codexAcp")?.copies[1];
  assert.ok(old);
  m.svc.updateChoice("codexAcp", old.real);
  assert.deepEqual(m.stored(), { pins: { codexAcp: old.real } }, "选择要存盘");
  const run = m.svc.resolve("codex-acp");
  assert.equal(run?.file, old.path);
  assert.ok(
    run?.env.PATH?.startsWith(`${m.nvm("v22.0.0")}/bin:`),
    "拿对这一版的 node",
  );
  assert.throws(() => m.svc.updateChoice("codexAcp", "/nope"), ApiError);
  fs.rmSync(m.nvm("v22.0.0"), { recursive: true, force: true });
  await m.svc.refresh(false);
  const acp = tool(m.svc, "codexAcp");
  assert.equal(acp?.pinnedMissing, true);
  assert.equal(acp?.active, acp?.copies[0]?.real, "退回 PATH 里那份");
  m.svc.updateChoice("codexAcp", null);
  assert.equal(tool(m.svc, "codexAcp")?.pinned, undefined);
});

test("环境：表里没有的命令在 PATH 里找；找不到回 undefined", async () => {
  const m = machine();
  await m.svc.refresh(false);
  assert.equal(m.svc.resolve("definitely-not-a-command-xyz"), undefined);
  assert.equal(m.svc.resolve("agy"), undefined);
});

test("环境：只有 Deskmate 自己装的那份能卸，卸掉包目录和指向它的命令", async () => {
  const m = machine();
  await m.svc.refresh(false);
  await assert.rejects(m.svc.deleteTool("codexAcp"), ApiError);
  await m.svc.deleteTool("codex");
  assert.equal(tool(m.svc, "codex")?.copies.length, 0);
  assert.equal(fs.existsSync(path.join(m.tools, "npm", "bin", "codex")), false);
  assert.equal(
    fs.existsSync(path.join(m.tools, "npm", "lib", "node_modules", "@openai")),
    false,
    "空的 scope 目录也拿掉",
  );
});

test("环境：经别的目录的软链找到的 npm 那份，起进程时它那个前缀的 bin 也排进 PATH 前面", async () => {
  const m = machine();
  const local = path.join(m.root, ".local", "bin");
  fs.mkdirSync(local, { recursive: true });
  fs.symlinkSync(
    path.join(m.nvm("v22.0.0"), "bin", "codex-acp"),
    path.join(local, "codex-acp"),
  );
  const svc = new EnvironmentService({
    home: m.root,
    tools: m.tools,
    store: { read: () => null, write: () => {} },
    events: { publish: () => {} },
    fetch: () => Promise.reject(new Error("offline")),
    arch: "arm64",
    shell: "/bin/zsh",
    openInTerminal: async () => {},
    readShell: async () => ({ PATH: `${local}:/usr/bin` }),
    known: [],
  });
  await svc.refresh(false);
  const run = svc.resolve("codex-acp");
  assert.equal(run?.file, path.join(local, "codex-acp"));
  assert.ok(
    run?.env.PATH?.startsWith(
      `${local}:${fs.realpathSync(m.nvm("v22.0.0"))}/bin:`,
    ),
    "那一版的 node 排在前面",
  );
});

test("环境：更新完重扫，版本追上了新版就不再标「有新版」（不用等第二天再查）", async () => {
  const m = machine(async (url) =>
    Response.json({
      version: url.includes("codex-acp") ? "2.13.0" : "0.170.0",
    }),
  );
  await m.svc.refresh(true);
  const old = () =>
    tool(m.svc, "codexAcp")?.copies.find((c) => c.real.includes("v22."));
  assert.deepEqual([old()?.version, old()?.latest], ["1.1.7", "2.13.0"]);
  // 像 npm install -g 那样把这份换成新版，再重扫（不重新查新版）
  const pkg = path.join(
    m.nvm("v22.0.0"),
    "lib",
    "node_modules",
    "@agentclientprotocol/codex-acp",
    "package.json",
  );
  fs.writeFileSync(pkg, JSON.stringify({ version: "2.13.0" }));
  await m.svc.refresh(false);
  assert.deepEqual([old()?.version, old()?.latest], ["2.13.0", undefined]);
});

test("环境：查新版没查到（断网）时，上次标的「有新版」留着、「上次检查」不记成现在", async () => {
  let online = true;
  const m = machine(async (url) => {
    if (!online) throw new Error("offline");
    return Response.json({
      version: url.includes("codex-acp") ? "2.13.0" : "0.170.0",
    });
  });
  await m.svc.refresh(true);
  const old = () =>
    tool(m.svc, "codexAcp")?.copies.find((c) => c.real.includes("v22."));
  assert.equal(old()?.latest, "2.13.0");
  const checked = m.svc.view().checkedAt;
  assert.ok(checked);
  online = false;
  await new Promise((r) => setTimeout(r, 5));
  await m.svc.refresh(true);
  assert.equal(old()?.latest, "2.13.0", "没查到不等于已经是最新");
  assert.equal(m.svc.view().checkedAt, checked, "这次没查成，不算检查过");
});
