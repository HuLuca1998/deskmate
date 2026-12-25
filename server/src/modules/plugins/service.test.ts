import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { ApiError } from "../../contract/api/errors.ts";
import {
  readPluginList,
  readStagedPlugin,
} from "../../contract/plugins/info.ts";
import { EventHub } from "../../http/events-hub.ts";
import { systemGit } from "../../plugins/git.ts";
import { JsonFile } from "../../store/json-file.ts";
import { PluginService } from "./service.ts";
import { PluginState } from "./state.ts";

const tempDirs: string[] = [];
const fixtures: {
  service: PluginService;
  state: PluginState;
  records: JsonFile;
}[] = [];
function tempDir(prefix: string): string {
  const dir = fs.mkdtempSync(prefix);
  tempDirs.push(dir);
  return dir;
}
afterEach(async () => {
  for (const s of fixtures.splice(0)) {
    await s.service.stopAll();
    s.state.flush();
    s.records.flush();
  }
  for (const dir of tempDirs.splice(0))
    fs.rmSync(dir, { recursive: true, force: true });
});

/** 在临时目录里造一个插件仓库，提交一次；返回仓库路径 */
function makeRepo(
  manifest: Record<string, unknown>,
  files: Record<string, string> = {},
): string {
  const dir = tempDir(path.join(os.tmpdir(), "plugin-repo-"));
  fs.writeFileSync(
    path.join(dir, "deskmate-plugin.json"),
    JSON.stringify(manifest),
  );
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "-m",
    "init",
  );
  return dir;
}

function recommit(dir: string, manifest: Record<string, unknown>): void {
  fs.writeFileSync(
    path.join(dir, "deskmate-plugin.json"),
    JSON.stringify(manifest),
  );
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "next"],
    { cwd: dir },
  );
}

const manifest = {
  id: "lyrics",
  name: "歌词",
  description: "逐字歌词",
  version: "0.1.0",
  engines: { deskmate: "^3.0" },
  main: "dist/main.js",
  contributes: {
    widgets: [
      { id: "two", title: "两行", description: "两行歌词", sizes: [[4, 2]] },
    ],
    settings: {
      fields: [
        {
          key: "offset",
          type: "number",
          label: "偏移",
          default: 0,
          min: -5,
          max: 5,
          step: 0.5,
        },
      ],
    },
  },
};

function setup() {
  const events = new EventHub();
  const seen: string[] = [];
  events.subscribe((e) => seen.push(e.type));
  const calls: string[] = [];
  const gone = new Map<string, (reason: string) => void>();
  const stateDir = tempDir(path.join(os.tmpdir(), "plugins-state-"));
  const cacheDir = tempDir(path.join(os.tmpdir(), "plugins-cache-"));
  const state = new PluginState({ stateDir, cacheDir }, events);
  const root = tempDir(path.join(os.tmpdir(), "plugins-root-"));
  const records = new JsonFile(
    tempDir(path.join(os.tmpdir(), "plugins-rec-")),
    "registry.json",
  );
  const service = new PluginService({
    root,
    records,
    git: systemGit,
    hosts: {
      start: (id, onGone) => {
        calls.push(`start ${id}`);
        gone.set(id, onGone);
      },
      stop: async (id) => {
        calls.push(`stop ${id}`);
      },
    },
    events,
    state,
  });
  const fixture = {
    service,
    state,
    stateDir,
    cacheDir,
    root,
    records,
    calls,
    seen,
    gone,
  };
  fixtures.push(fixture);
  return fixture;
}

const codeOf = async (
  p: Promise<unknown> | (() => unknown),
): Promise<number | undefined> => {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (err) {
    return err instanceof ApiError ? err.def.code : -1;
  }
  return undefined;
};

test("装：检查 → 主人点头 → 检出挪到位、起沙箱、推送；列表能被界面读回", async () => {
  const s = setup();
  const repo = makeRepo(manifest, {
    "dist/main.js": "export function activate() {}",
  });
  const staged = readStagedPlugin(await s.service.inspect(repo, undefined));
  assert.ok(staged, "检查的结果界面读得回来");
  assert.equal(staged.manifest.id, "lyrics");
  assert.equal(staged.upgrade, undefined);
  assert.deepEqual(s.calls, [], "点头之前不起");
  const list = readPluginList(await s.service.install(staged.token));
  assert.equal(list.length, 1);
  assert.equal(list[0]?.status, "running");
  assert.ok(fs.existsSync(path.join(s.root, "lyrics", "dist", "main.js")));
  assert.ok(
    !fs.existsSync(path.join(s.root, ".staging", staged.token)),
    "临时检出挪走了",
  );
  assert.deepEqual(s.calls, ["start lyrics"]);
  assert.ok(s.seen.includes("plugins.changed"));
  assert.equal(
    await codeOf(async () => await s.service.install(staged.token)),
    40402,
    "同一个 token 不能装两次",
  );
});

test("清单坏了、接口版本对不上、同名不同源：不装，临时检出清掉", async () => {
  const s = setup();
  const bad = makeRepo({ ...manifest, id: "system" });
  assert.equal(await codeOf(s.service.inspect(bad, undefined)), 42200);
  const old = makeRepo({ ...manifest, engines: { deskmate: "^1.0" } });
  assert.equal(await codeOf(s.service.inspect(old, undefined)), 42201);
  assert.deepEqual(
    fs.readdirSync(path.join(s.root, ".staging")),
    [],
    "没留下检出",
  );
  const a = makeRepo(manifest, { "dist/main.js": "" });
  const staged = readStagedPlugin(await s.service.inspect(a, undefined));
  assert.ok(staged);
  await s.service.install(staged.token);
  const b = makeRepo(manifest, { "dist/main.js": "" });
  assert.equal(await codeOf(s.service.inspect(b, undefined)), 40903);
  assert.equal(
    await codeOf(s.service.inspect("/no/such/repo", undefined)),
    50208,
  );
});

test("1.x 的旧插件（清单里有 2.0 去掉的字段）：报接口对不上而不是清单坏了；装着的显示不兼容，更新到 3.0 能起来", async () => {
  const s = setup();
  const v1 = {
    ...manifest,
    engines: { deskmate: "^1.3" },
    permissions: { hosts: ["https://lrclib.net"], media: true },
  };
  const oldRepo = makeRepo(v1, { "dist/main.js": "" });
  assert.equal(
    await codeOf(s.service.inspect(oldRepo, undefined)),
    42201,
    "要报接口版本对不上",
  );
  // 已经装着的（0.3.x 时装的）：存盘和目录照旧，新版读到的是 1.x 清单
  const repo = makeRepo(manifest, { "dist/main.js": "" });
  const staged = readStagedPlugin(await s.service.inspect(repo, undefined));
  assert.ok(staged);
  await s.service.install(staged.token);
  fs.writeFileSync(
    path.join(s.root, "lyrics", "deskmate-plugin.json"),
    JSON.stringify(v1),
  );
  s.records.flush();
  const again = new PluginService({
    root: s.root,
    records: s.records,
    git: systemGit,
    hosts: { start: (id) => s.calls.push(`boot ${id}`), stop: async () => {} },
    events: new EventHub(),
    state: s.state,
  });
  again.startAll();
  assert.equal(readPluginList(again.list())[0]?.status, "incompatible");
  assert.ok(!s.calls.includes("boot lyrics"), "不兼容的不起");
  // 点更新：拉到 3.0 的那份，装上就起
  const up = readStagedPlugin(await again.upgrade("lyrics"));
  assert.ok(up);
  await again.install(up.token);
  assert.equal(readPluginList(again.list())[0]?.status, "running");
  assert.ok(s.calls.includes("boot lyrics"));
  await again.stopAll();
});

test("更新：多要的权限列出来；换上新提交后重新起", async () => {
  const s = setup();
  const repo = makeRepo(manifest, { "dist/main.js": "" });
  const first = readStagedPlugin(await s.service.inspect(repo, undefined));
  assert.ok(first);
  await s.service.install(first.token);
  recommit(repo, {
    ...manifest,
    permissions: {
      tools: true,
    },
    tools: [{ name: "lyrics_now", description: "d" }],
  });
  const next = readStagedPlugin(await s.service.upgrade("lyrics"));
  assert.ok(next?.upgrade);
  assert.equal(next.upgrade.addedTools, true);
  assert.equal(next.upgrade.from, first.commit);
  const list = readPluginList(await s.service.install(next.token));
  assert.equal(list[0]?.commit, next.commit);
  assert.notEqual(next.commit, first.commit);
  assert.deepEqual(s.calls, ["start lyrics", "stop lyrics", "start lyrics"]);
});

test("开关、崩溃、卸载；重启后按存盘恢复", async () => {
  const s = setup();
  const repo = makeRepo(manifest, { "dist/main.js": "" });
  const staged = readStagedPlugin(await s.service.inspect(repo, undefined));
  assert.ok(staged);
  await s.service.install(staged.token);
  s.service.setWidgetView("lyrics", "two", { shape: "heading", title: "hi" });
  assert.equal(Object.keys(s.state.listViews().views).length, 1);
  // 崩了：标成出错，组件内容撤回
  s.gone.get("lyrics")?.("process gone: crashed");
  let list = readPluginList(s.service.list());
  assert.equal(list[0]?.status, "error");
  assert.deepEqual(s.state.listViews().views, {});
  assert.equal(s.service.active("lyrics"), undefined, "出错的插件不再发文件");
  // 关了再开：重新起
  await s.service.setEnabled("lyrics", false);
  list = readPluginList(s.service.list());
  assert.equal(list[0]?.status, "disabled");
  await s.service.setEnabled("lyrics", true);
  assert.equal(readPluginList(s.service.list())[0]?.status, "running");
  // 重启：另起一个 service 读同一份存盘
  s.records.flush();
  const again = new PluginService({
    root: s.root,
    records: s.records,
    git: systemGit,
    hosts: { start: (id) => s.calls.push(`boot ${id}`), stop: () => {} },
    events: new EventHub(),
    state: s.state,
  });
  again.startAll();
  assert.ok(s.calls.includes("boot lyrics"));
  // 卸载：代码和数据都删掉
  s.service.updateSettings("lyrics", { offset: 1.5 });
  await s.service.remove("lyrics", false);
  assert.ok(!fs.existsSync(path.join(s.root, "lyrics")));
  assert.deepEqual(readPluginList(s.service.list()), []);
  assert.deepEqual(s.state.settings("lyrics", []), {});
  assert.equal(
    await codeOf(async () => await s.service.remove("lyrics", false)),
    40401,
  );
});

test("组件内容：只收清单里声明过的组件；设置值按设置项检查", async () => {
  const s = setup();
  const repo = makeRepo(manifest, { "dist/main.js": "" });
  const staged = readStagedPlugin(await s.service.inspect(repo, undefined));
  assert.ok(staged);
  await s.service.install(staged.token);
  assert.equal(
    await codeOf(() =>
      s.service.setWidgetView("lyrics", "nope", { shape: "x" }),
    ),
    40001,
  );
  assert.equal(
    await codeOf(() =>
      s.service.setWidgetView("lyrics", "two", { title: "no shape" }),
    ),
    40001,
  );
  assert.equal(
    await codeOf(() => s.service.updateSettings("lyrics", { offset: 9 })),
    40001,
  );
  assert.deepEqual(s.service.settingsOf("lyrics").values, { offset: 0 });
});

test("存盘里记着、目录里的清单却坏了：标成出错，不起", () => {
  const s = setup();
  fs.mkdirSync(path.join(s.root, "lyrics"));
  fs.writeFileSync(
    path.join(s.root, "lyrics", "deskmate-plugin.json"),
    "{not json",
  );
  s.records.write({
    plugins: [
      { id: "lyrics", source: "/x", commit: "a".repeat(40), enabled: true },
    ],
  });
  s.records.flush();
  s.service.startAll();
  const raw = s.service.list().plugins[0] as Record<string, unknown>;
  assert.equal(raw.status, "error");
  const list = readPluginList(s.service.list());
  assert.equal(list[0]?.manifest.id, "lyrics", "界面读得到，才能卸载");
  assert.equal(list[0]?.status, "error");
  assert.deepEqual(s.calls, []);
});

test("插件关掉、出错、卸载时，它的桌面卡片跟着关", async () => {
  const closed: string[] = [];
  const events = new EventHub();
  const state = new PluginState({}, events);
  const service = new PluginService({
    root: tempDir(path.join(os.tmpdir(), "plugins-root-")),
    records: new JsonFile(undefined, "r"),
    git: systemGit,
    hosts: { start: () => {}, stop: () => {} },
    events,
    state,
    lifecycle: {
      stopped: (id: string) => closed.push(id),
      removed: (id: string) => closed.push(`removed ${id}`),
    },
  });
  const repo = makeRepo(manifest, { "dist/main.js": "" });
  const staged = readStagedPlugin(await service.inspect(repo, undefined));
  assert.ok(staged);
  await service.install(staged.token);
  await service.setEnabled("lyrics", false);
  await service.setEnabled("lyrics", true);
  service.fail("lyrics", "boom");
  await service.remove("lyrics", false);
  assert.deepEqual(closed, ["lyrics", "lyrics", "removed lyrics"]);
});

test("两个确认页同时开着：先装了别处的同名插件，后点的那个不装", async () => {
  const s = setup();
  const a = makeRepo(manifest, { "dist/main.js": "" });
  const b = makeRepo(manifest, { "dist/main.js": "" });
  const first = readStagedPlugin(await s.service.inspect(a, undefined));
  const second = readStagedPlugin(await s.service.inspect(b, undefined));
  assert.ok(first && second);
  await s.service.install(first.token);
  assert.equal(
    await codeOf(async () => await s.service.install(second.token)),
    40903,
  );
  assert.equal(readPluginList(s.service.list())[0]?.source, a);
});

test("卸载时留下的数据：同一来源装回来接着用，别的来源装上同名插件就清掉", async () => {
  const s = setup();
  const removed: string[] = [];
  const service = new PluginService({
    root: s.root,
    records: s.records,
    git: systemGit,
    hosts: { start: () => {}, stop: () => {} },
    events: new EventHub(),
    state: s.state,
    lifecycle: { stopped: () => {}, removed: (id) => removed.push(id) },
  });
  const a = makeRepo(manifest, { "dist/main.js": "" });
  const install = async (repo: string) => {
    const st = readStagedPlugin(await service.inspect(repo, undefined));
    assert.ok(st);
    await service.install(st.token);
  };
  await install(a);
  service.updateSettings("lyrics", { offset: 1.5 });
  await service.remove("lyrics", true);
  await install(a);
  assert.deepEqual(
    service.settingsOf("lyrics").values,
    { offset: 1.5 },
    "同一来源接着用",
  );
  await service.remove("lyrics", true);
  await install(`${a}/`);
  assert.deepEqual(
    service.settingsOf("lyrics").values,
    { offset: 1.5 },
    "同一个来源换个写法装回来，留着的数据还在",
  );
  await service.remove("lyrics", true);
  await install(makeRepo(manifest, { "dist/main.js": "" }));
  assert.deepEqual(
    service.settingsOf("lyrics").values,
    { offset: 0 },
    "别的来源拿不到",
  );
  assert.deepEqual(removed, ["lyrics"], "浏览器存的东西也清了");
});

test("清单太大、清单是指到外面的符号链接：都当不合格", async () => {
  const s = setup();
  // 清单本身合格，只是塞了一个没人读的大字段：只有大小上限能拦住它
  const big = makeRepo({ ...manifest, padding: "x".repeat(70_000) });
  assert.equal(await codeOf(s.service.inspect(big, undefined)), 42200);
  const outside = tempDir(path.join(os.tmpdir(), "outside-"));
  fs.writeFileSync(path.join(outside, "m.json"), JSON.stringify(manifest));
  const link = makeRepo({});
  fs.rmSync(path.join(link, "deskmate-plugin.json"));
  fs.symlinkSync(
    path.join(outside, "m.json"),
    path.join(link, "deskmate-plugin.json"),
  );
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "link"],
    { cwd: link },
  );
  assert.equal(await codeOf(s.service.inspect(link, undefined)), 42200);
});

test("仓库默认 setting.json：安装时校验并落盘到 state/<id>/setting.json，升级保留用户修改", async () => {
  const s = setup();
  const repo = makeRepo(manifest, {
    "dist/main.js": "",
    "setting.json": JSON.stringify({ offset: 2.5, unknownKey: "drop-me" }),
  });
  const staged = readStagedPlugin(await s.service.inspect(repo, undefined));
  assert.ok(staged);
  await s.service.install(staged.token);

  const settingPath = path.join(s.stateDir, "lyrics", "setting.json");
  assert.ok(fs.existsSync(settingPath), "安装时应把 setting.json 放到默认位置");
  assert.deepEqual(JSON.parse(fs.readFileSync(settingPath, "utf8")), {
    offset: 2.5,
  });
  assert.deepEqual(s.service.settingsOf("lyrics").values, { offset: 2.5 });

  // 用户改了设置后再升级：保留用户已改的值，不回退到仓库默认值
  s.service.updateSettings("lyrics", { offset: -1.5 });
  s.state.flush();
  fs.writeFileSync(
    path.join(repo, "setting.json"),
    JSON.stringify({ offset: 4 }),
  );
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "v2"],
    { cwd: repo },
  );
  const up = readStagedPlugin(await s.service.upgrade("lyrics"));
  assert.ok(up);
  await s.service.install(up.token);
  assert.deepEqual(s.service.settingsOf("lyrics").values, { offset: -1.5 });
});
