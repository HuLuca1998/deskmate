import assert from "node:assert/strict";
import { test } from "node:test";
import {
  patchPetLinkage,
  readPetActivityInput,
  readPetPresentation,
  readPetReactionInput,
  resolvePetLinkage,
} from "./pet.ts";
import { readManifest } from "./plugins/manifest.ts";

test("宠物活动与反应入参校验：缺省姿态、气泡截断、时长夹紧、非法字段拦截", () => {
  // vibing 默认姿态为 perch（坐岛边悬空）
  const vibe = readPetActivityInput({
    event: "music",
    state: "vibing",
    bubble: "   很长很长很长的一段测试提示文案超过二十四个字符会被截断   ",
  });
  assert.ok(vibe);
  assert.equal(vibe.posture, "perch");
  assert.equal(vibe.tempo, "normal");
  assert.equal(vibe.bubble?.length, 24);
  assert.equal(readPetActivityInput({ state: "fly" }), undefined);
  assert.equal(
    readPetActivityInput({
      state: "waiting",
      action: { type: "exec", target: "a" },
    }),
    undefined,
  );

  // 反应时长夹在 800..8000ms，mood 按种类自动补默认
  const r = readPetReactionInput({ kind: "celebrate", durationMs: 99_999 });
  assert.ok(r);
  assert.equal(r.mood, "ok");
  assert.equal(r.durationMs, 8_000);
  const short = readPetReactionInput({ kind: "hop", durationMs: 50 });
  assert.equal(short?.durationMs, 800);
  assert.equal(readPetReactionInput({ kind: "nope" }), undefined);
});

test("宠物展示态解析与插件联动开关：只收清单里声明过的事件", () => {
  const pres = readPetPresentation({
    activity: {
      plugin: "lyrics",
      event: "music",
      state: "vibing",
      posture: "perch",
      tempo: "normal",
    },
    reaction: {
      seq: 3,
      plugin: "lyrics",
      event: "track",
      kind: "hop",
      mood: "info",
      durationMs: 2500,
    },
  });
  assert.equal(pres?.activity?.plugin, "lyrics");
  assert.equal(pres?.reaction?.seq, 3);
  assert.equal(
    readPetPresentation({
      activity: { plugin: "../bad", state: "vibing" },
      reaction: null,
    }),
    undefined,
  );

  const declared = [
    { id: "music", label: "听歌", default: true },
    { id: "track", label: "切歌", default: false },
  ];
  const init = resolvePetLinkage(declared, undefined);
  assert.deepEqual(init, {
    enabled: true,
    events: { music: true, track: false },
  });
  const patched = patchPetLinkage(declared, init, {
    enabled: true,
    events: { music: false, track: true, unknown: true },
  });
  assert.deepEqual(patched, {
    enabled: true,
    events: { music: false, track: true },
  });
});

test("插件清单支持 permissions.pet 与 contributes.petEvents", () => {
  const res = readManifest({
    id: "demo-pet",
    name: "测试",
    description: "测试宠物联动",
    version: "1.0.0",
    engines: { deskmate: "^1.2" },
    permissions: { pet: true },
    contributes: {
      petEvents: [
        {
          id: "music",
          label: "听歌伴随",
          description: "播歌时悬空晃腿",
          default: true,
        },
        { id: "alert", label: "通知", default: false },
      ],
    },
  });
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.manifest.permissions.pet, true);
    assert.equal(res.manifest.petEvents.length, 2);
    assert.equal(res.manifest.petEvents[1]?.default, false);
  }
});
