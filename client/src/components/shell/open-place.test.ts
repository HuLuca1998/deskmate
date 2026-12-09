import assert from "node:assert/strict";
import { test } from "node:test";
import { placeOpen, sideWidth } from "./open-place.ts";

const chat = { id: "chat:1", group: "g1", side: false };
const home = { id: "home", group: "g1", side: false };
const files = { id: "pluginWsFiles", group: "g2", side: true };
const git = { id: "pluginWsGit", group: "g2", side: true };

test("没开过：有现成的工作台组就叠进去，没有就在对话右边另起一组，连对话都没有走老办法", () => {
  assert.deepEqual(placeOpen([chat, home], files.id, chat.id), { kind: "right", reference: chat.id });
  assert.deepEqual(placeOpen([chat, git], files.id, chat.id), { kind: "within", reference: git.id });
  assert.deepEqual(placeOpen([home], files.id, undefined), { kind: "default" });
  assert.deepEqual(placeOpen([home], files.id, "chat:gone"), { kind: "default" });
});

test("已经开着：不在对话那组就只切过去；和对话叠在一组就挪出来，不盖住对话", () => {
  assert.deepEqual(placeOpen([chat, files], files.id, chat.id), { kind: "activate" });
  assert.deepEqual(placeOpen([files], files.id, undefined), { kind: "activate" });
  const stacked = { ...files, group: "g1" };
  assert.deepEqual(placeOpen([chat, stacked], files.id, chat.id), { kind: "move", reference: chat.id });
  assert.deepEqual(placeOpen([chat, stacked, git], files.id, chat.id), {
    kind: "move",
    reference: chat.id,
    into: git.id,
  });
});

test("和对话同组的插件面板不算工作台组：不然新面板又叠到对话上", () => {
  const stackedGit = { ...git, group: "g1" };
  assert.deepEqual(placeOpen([chat, stackedGit], files.id, chat.id), { kind: "right", reference: chat.id });
});

test("右边那组的宽度：默认 42%，两边都留够保底；分不出两边就不并排", () => {
  assert.equal(sideWidth(1000), 420);
  assert.equal(sideWidth(760), 340);
  assert.equal(sideWidth(730), 340);
  assert.equal(sideWidth(719), undefined);
  assert.equal(sideWidth(Number.NaN), undefined);
  assert.equal(sideWidth(2000), 840);
});
