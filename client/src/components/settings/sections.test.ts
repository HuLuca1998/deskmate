import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findSection,
  flattenSections,
  matches,
  resolveSection,
  type SettingItem,
  type SettingsEnv,
  type SettingsSection,
  searchSections,
} from "./sections.ts";

const item: SettingItem = {
  id: "menu",
  name: "settings:menu.name",
  note: "settings:menu.note",
  control: () => null,
};
// 假的翻译：键 → 文字
const words: Record<string, string> = {
  "settings:menu.name": "菜单",
  "settings:menu.note": "三档：图标加文字、只有图标、隐藏。VS Code 风格",
  "plugins:section": "插件",
  "plugin:lyrics:name": "歌词",
  "plugin:lyrics:offset": "歌词偏移",
};
const t = (key: string) => words[key] ?? key;

const lookSection: SettingsSection = {
  id: "look",
  title: "settings:section.look",
  icon: null,
  items: [item],
};

const lyricsSection: SettingsSection = {
  id: "plugin:lyrics",
  title: "plugin:lyrics:name",
  icon: null,
  items: [
    {
      id: "offset",
      name: "plugin:lyrics:offset",
      searchExtra: "plugin:lyrics:name",
      control: () => null,
    },
  ],
};

const pluginsSection: SettingsSection = {
  id: "plugins",
  title: "plugins:section",
  icon: null,
  items: [],
  children: [lyricsSection],
};

const tree = [lookSection, pluginsSection];
const fakeEnv = {} as SettingsEnv;

test("搜索：翻译后的名字、说明或附加词里有这个词就算", () => {
  assert.ok(matches(item, "菜单", t));
  assert.ok(matches(item, "图标", t));
  assert.ok(!matches(item, "主题", t));
  assert.ok(!matches(item, "settings:menu", t), "搜的是翻译后的字，不是键");
  const lyricsItem = lyricsSection.items[0];
  assert.ok(lyricsItem);
  assert.ok(matches(lyricsItem, "歌词", t), "无 note 时也能按 searchExtra 命中");
});

test("搜索：空的和只有空格的不筛；不分大小写", () => {
  assert.ok(matches(item, "", t));
  assert.ok(matches(item, "   ", t));
  assert.ok(matches(item, "vs code", t));
});

test("分类树：摊平、按 id 查找、插件卸掉后子菜单退回「插件」总览", () => {
  assert.deepEqual(
    flattenSections(tree).map((e) => [e.section.id, e.parent?.id]),
    [
      ["look", undefined],
      ["plugins", undefined],
      ["plugin:lyrics", "plugins"],
    ],
  );
  const found = findSection(tree, "plugin:lyrics");
  assert.equal(found?.section.id, "plugin:lyrics");
  assert.equal(found?.parent?.id, "plugins");
  assert.equal(resolveSection(tree, "plugin:removed")?.section.id, "plugins", "卸载后回到插件页");
  assert.equal(resolveSection(tree, "unknown")?.section.id, "look", "不认识的退回第一页");
});

test("跨分类搜索：能搜到插件子菜单里的项，并带上父分类", () => {
  const hits = searchSections(tree, "偏移", fakeEnv, t);
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.section.id, "plugin:lyrics");
  assert.equal(hits[0]?.parent?.id, "plugins");
  assert.deepEqual(
    hits[0]?.items.map((i) => i.id),
    ["offset"],
  );
  assert.deepEqual(searchSections(tree, "   ", fakeEnv, t), []);
});
