import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readPluginList,
  readStagedPlugin,
  readWidgetViewEvent,
} from "./info.ts";
import { readRef, readSource } from "./source.ts";

const manifest = {
  id: "lyrics",
  name: "歌词",
  description: "d",
  version: "0.1.0",
  engines: { deskmate: "^1.0" },
};
const commit = "a".repeat(40);

test("插件地址：https、ssh、git@ 简写、本机绝对路径；能被当成参数或带空白的不收", () => {
  assert.equal(
    readSource("https://github.com/a/b.git"),
    "https://github.com/a/b.git",
  );
  assert.equal(
    readSource(" git@github.com:a/b.git "),
    "git@github.com:a/b.git",
  );
  assert.equal(readSource("ssh://git@host/a/b"), "ssh://git@host/a/b");
  assert.equal(
    readSource("/Users/me/plugins/lyrics"),
    "/Users/me/plugins/lyrics",
  );
  assert.equal(readSource("--upload-pack=touch /tmp/x"), undefined);
  assert.equal(readSource("-oProxyCommand=x"), undefined);
  assert.equal(readSource("-oProxy@evil.com:a/b"), undefined);
  assert.equal(readSource("ext::sh -c touch% /tmp/x"), undefined);
  assert.equal(readSource("http://github.com/a/b"), undefined, "不走明文 http");
  assert.equal(readSource("relative/path"), undefined);
  assert.equal(readSource("https://a.com/x y"), undefined);
  assert.equal(readSource(42), undefined);
  assert.equal(readRef("v1.2.0"), "v1.2.0");
  assert.equal(readRef("feature/x"), "feature/x");
  assert.equal(readRef("-b"), undefined);
  assert.equal(readRef("a..b"), undefined);
  assert.equal(readRef("a b"), undefined);
});

test("插件列表：清单在收的一端重新查；坏的项、重复的 id 丢掉", () => {
  const good = {
    manifest,
    source: "/x",
    commit,
    enabled: true,
    status: "running",
  };
  const list = readPluginList({
    plugins: [
      good,
      { ...good, manifest: { ...manifest, id: "system" } },
      { ...good, status: "flying" },
      { ...good, commit: "abc" },
      good,
    ],
  });
  assert.equal(list.length, 1);
  assert.equal(list[0]?.manifest.id, "lyrics");
  assert.deepEqual(readPluginList({ plugins: "no" }), []);
  assert.deepEqual(readPluginList(null), []);
});

test("检查过的插件：token、提交号、更新时多要的权限", () => {
  const staged = { token: "abcdefgh12", manifest, source: "/x", commit };
  assert.ok(readStagedPlugin(staged));
  assert.equal(readStagedPlugin({ ...staged, token: "short" }), undefined);
  const up = readStagedPlugin({
    ...staged,
    upgrade: { from: commit, addedHosts: ["https://a.com"], addedMedia: false },
  });
  assert.deepEqual(up?.upgrade?.addedHosts, ["https://a.com"]);
  assert.equal(
    readStagedPlugin({
      ...staged,
      upgrade: { from: "x", addedHosts: [], addedMedia: false },
    }),
    undefined,
  );
});

test("组件内容推送：组件 id 的格式、有 shape、不太大；null 是撤回", () => {
  assert.deepEqual(readWidgetViewEvent({ widget: "lyrics.two", view: null }), {
    widget: "lyrics.two",
    view: null,
  });
  assert.ok(
    readWidgetViewEvent({ widget: "lyrics.two", view: { shape: "heading" } }),
  );
  assert.equal(
    readWidgetViewEvent({ widget: "two", view: { shape: "heading" } }),
    undefined,
  );
  assert.equal(
    readWidgetViewEvent({ widget: "lyrics.two", view: { title: "x" } }),
    undefined,
  );
  const big = { shape: "heading", title: "x".repeat(20_000) };
  assert.equal(
    readWidgetViewEvent({ widget: "lyrics.two", view: big }),
    undefined,
  );
});

test("清单坏了但标着出错的插件：用只有 id 的空清单列出来，好让主人卸掉；没标出错的照样丢掉", () => {
  const broken = {
    id: "lyrics",
    manifest: { nope: 1 },
    source: "/x",
    commit,
    enabled: true,
    status: "error",
    error: "bad",
  };
  const list = readPluginList({ plugins: [broken] });
  assert.equal(list.length, 1);
  assert.equal(list[0]?.manifest.name, "lyrics");
  assert.deepEqual(list[0]?.manifest.menu, []);
  assert.deepEqual(
    readPluginList({ plugins: [{ ...broken, status: "running" }] }),
    [],
  );
  assert.deepEqual(
    readPluginList({ plugins: [{ ...broken, id: "Bad Id" }] }),
    [],
  );
});

test("升级的 tools 与 MCP 字段逐项检查，坏数组整份回退", () => {
  const base = {
    token: "abcdefgh",
    manifest: {
      id: "sample",
      name: "sample",
      description: "d",
      version: "1.0.0",
      engines: { deskmate: "^1.0" },
    },
    source: "https://example.com/a",
    commit: "a".repeat(40),
  };
  const upgrade = { from: "b".repeat(40), addedHosts: [], addedMedia: false };
  const good = readStagedPlugin({
    ...base,
    upgrade: { ...upgrade, addedTools: true, mcpChanged: ["a", "b"] },
  });
  assert.equal(good?.upgrade?.addedTools, true);
  assert.deepEqual(good?.upgrade?.mcpChanged, ["a", "b"]);
  const bad = readStagedPlugin({
    ...base,
    upgrade: { ...upgrade, addedTools: "yes", mcpChanged: ["a", 1] },
  });
  assert.equal(bad?.upgrade?.addedTools, false);
  assert.deepEqual(bad?.upgrade?.mcpChanged, []);
});

test("插件重启时间：只接收有限非负数字", () => {
  const base = {
    manifest,
    source: "/x",
    commit,
    enabled: true,
    status: "error",
  };
  for (const retryAt of [0, 123456])
    assert.equal(
      readPluginList({ plugins: [{ ...base, retryAt }] })[0]?.retryAt,
      retryAt,
    );
  for (const retryAt of [-1, Infinity, NaN, "123", null])
    assert.equal(
      readPluginList({ plugins: [{ ...base, retryAt }] })[0]?.retryAt,
      undefined,
    );
});

test("工作区升级能力逐项读取，只保留 files 和 git", () => {
  const raw = {
    token: "abcdefgh",
    manifest,
    source: "https://example.com/repo",
    commit: "a".repeat(40),
    upgrade: {
      from: "b".repeat(40),
      addedHosts: [],
      addedMedia: false,
      addedWorkspace: ["files", "write", "git", null],
    },
  };
  assert.deepEqual(readStagedPlugin(raw)?.upgrade?.addedWorkspace, [
    "files",
    "git",
  ]);
});
