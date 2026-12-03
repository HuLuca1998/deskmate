import assert from "node:assert/strict";
import { test } from "node:test";
import {
  readPetActivityInput,
  readPetReactionInput,
} from "../../contract/pet.ts";
import type { PluginManifest } from "../../contract/plugins/manifest.ts";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { PetService } from "./service.ts";

function manifest(
  id: string,
  events: { id: string; label: string; default: boolean }[],
): PluginManifest {
  return {
    id,
    name: id,
    description: id,
    version: "1.0.0",
    engine: "^1.2",
    ui: "",
    permissions: {
      hosts: [],
      media: false,
      pet: true,
      systemMonitor: false,
      tools: false,
    },
    menu: [{ id: "main", title: "主界面", icon: "music", page: "index.html" }],
    widgets: [],
    desktop: [
      { id: "card", title: "卡片", page: "card.html", width: 320, height: 180 },
    ],
    petEvents: events,
    mcp: [],
    settings: { fields: [] },
  };
}

test("多插件优先级仲裁与按插件/事件开关闸门", () => {
  const events = new EventHub();
  let globalPet = true;
  const mMusic = manifest("music-a", [
    { id: "music", label: "听歌", default: true },
    { id: "track", label: "切歌", default: true },
  ]);
  const mTasks = manifest("tasks-b", [
    { id: "decision", label: "决策", default: true },
  ]);
  const map = new Map<string, PluginManifest>([
    ["music-a", mMusic],
    ["tasks-b", mTasks],
  ]);
  const actions: string[] = [];
  const svc = new PetService({
    file: new JsonFile(undefined, "pet-test.json"),
    events,
    petEnabled: () => globalPet,
    manifestOf: (id) => map.get(id),
    activeManifestOf: (id) => map.get(id),
    onAction: (pid, _m, act) =>
      actions.push(`${pid}:${act.type}:${act.target}`),
  });

  // 1) 音乐插件进入悬空听歌态
  svc.setActivity(
    "music-a",
    mMusic,
    readPetActivityInput({ event: "music", state: "vibing" }) ?? null,
  );
  assert.equal(svc.getState().activity?.state, "vibing");
  assert.equal(svc.getState().activity?.posture, "perch");

  // 2) 决策插件报 waiting，之后音乐插件再次更新 vibing，waiting 优先级仍高于更新的 vibing
  svc.setActivity(
    "tasks-b",
    mTasks,
    readPetActivityInput({
      event: "decision",
      state: "waiting",
      bubble: "等你确认",
      action: { type: "openPanel", target: "main" },
    }) ?? null,
  );
  svc.setActivity(
    "music-a",
    mMusic,
    readPetActivityInput({ event: "music", state: "vibing", tempo: "fast" }) ??
      null,
  );
  assert.equal(svc.getState().activity?.plugin, "tasks-b");
  assert.equal(svc.getState().activity?.state, "waiting");

  // 3) 点击决策动作转发给宿主，非法目标被拒绝
  svc.triggerAction("tasks-b", { type: "openPanel", target: "main" });
  assert.deepEqual(actions, ["tasks-b:openPanel:main"]);
  assert.throws(() =>
    svc.triggerAction("tasks-b", { type: "openPanel", target: "ghost" }),
  );

  // 4) 关掉 tasks-b 的宠物联动开关：立刻清除 waiting，宠物回落到 music-a 的 vibing
  svc.updateLinkage("tasks-b", { enabled: false });
  assert.equal(svc.getState().activity?.plugin, "music-a");
  assert.equal(svc.getState().activity?.state, "vibing");

  // 5) 关掉 music-a 里的 music 事件开关：立刻清除 vibing，且切歌反应受独立事件开关控制
  svc.updateLinkage("music-a", { events: { music: false, track: true } });
  assert.equal(svc.getState().activity, null);
  const hop = readPetReactionInput({
    event: "track",
    kind: "hop",
    durationMs: 2000,
  });
  assert.ok(hop);
  svc.react("music-a", mMusic, hop);
  assert.equal(svc.getState().reaction?.kind, "hop");

  // 6) 关掉全局宠物开关：对外立刻空态；停用插件清空状态
  globalPet = false;
  svc.syncGlobalEnabled();
  assert.deepEqual(svc.getState(), { activity: null, reaction: null });
  globalPet = true;
  svc.clearPlugin("music-a");
  assert.equal(svc.getState().reaction, null);
  svc.stop();
});
