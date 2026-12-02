import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { pickMarketText, readMarketRegistry } from "./plugin-market.ts";

test("随包附带的 plugin-market.json 全部通过校验且含已注册插件", () => {
  const raw = JSON.parse(fs.readFileSync(new URL("./plugin-market.json", import.meta.url), "utf8"));
  const list = readMarketRegistry(raw);
  assert.ok(list.length >= 1, "插件市场清单至少包含一个已注册插件");
  for (const item of list) {
    assert.ok(item.repo.startsWith("https://"));
    assert.ok(pickMarketText(item.name, "zh-CN").length > 0);
    assert.ok(pickMarketText(item.summary, "en-US").length > 0);
  }
});

test("坏条目、非 https 仓库、重复 id 都被过滤", () => {
  const good = {
    id: "demo-one",
    name: { "zh-CN": "示例", "en-US": "Demo" },
    summary: { "zh-CN": "说明", "en-US": "Desc" },
    repo: "https://github.com/org/repo",
    author: "org",
    icon: "music",
    tags: ["music"],
  };
  const got = readMarketRegistry([
    null,
    { ...good, id: "BAD_ID" },
    { ...good, id: "http-only", repo: "http://insecure.example/a/b" },
    { ...good, id: "no-name", name: {} },
    good,
    { ...good, author: "dup" },
  ]);
  assert.equal(got.length, 1);
  assert.equal(got[0]?.id, "demo-one");
  assert.equal(got[0]?.repo, good.repo);
  assert.equal(got[0]?.author, "org");
  assert.equal(pickMarketText(got[0]?.name ?? {}, "zh-CN"), "示例");
  assert.equal(pickMarketText(got[0]?.name ?? {}, "ja-JP"), "Demo");
});
