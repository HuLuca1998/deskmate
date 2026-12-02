import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDiscordActivity,
  DEFAULT_DISCORD_SETTINGS,
  DISCORD_DEFAULT_CLIENT_ID,
  patchDiscordSettings,
  pauseClearDelayMs,
  playerMetaOf,
  readDiscordSettings,
  readDiscordState,
} from "./discord.ts";
import type { NowPlaying } from "./media.ts";

const NOW = 1_800_000_000_000;
const track: NowPlaying = {
  trackKey: "k1",
  title: "The Forum",
  artist: "MULA",
  album: "Rome",
  durationMs: 180_000,
  positionMs: 30_000,
  atMs: NOW - 5_000,
  rate: 1,
  playing: true,
  player: "com.netease.163music",
};

test("Discord 设置读写与补丁：非法值退回默认或保留原值，自定义 ID 校验 17～22 位纯数字", () => {
  const s = readDiscordSettings({
    enabled: true,
    line1: "artist",
    pauseBehavior: "bad",
    clientId: "not-a-number",
  });
  assert.equal(s.enabled, true);
  assert.equal(s.line1, "artist");
  assert.equal(s.pauseBehavior, DEFAULT_DISCORD_SETTINGS.pauseBehavior);
  assert.equal(s.clientId, "");

  const patched = patchDiscordSettings(s, {
    pauseBehavior: "30s",
    clientId: "123456789012345678",
  });
  assert.equal(patched.pauseBehavior, "30s");
  assert.equal(patched.clientId, "123456789012345678");
  assert.equal(patchDiscordSettings(patched, { clientId: "" }).clientId, "");
});

test("拼装 Discord SET_ACTIVITY：歌名歌手专辑、前缀、时间戳、封面、隐藏浏览器", () => {
  const settings = { ...DEFAULT_DISCORD_SETTINGS, enabled: true };
  const built = buildDiscordActivity(track, settings, {
    artworkUrl: "https://example.com/art.jpg",
    nowMs: NOW,
  });
  assert.ok(built);
  assert.equal(built.appId, playerMetaOf("com.netease.163music").appId);
  assert.equal(built.activity.type, 2);
  assert.equal(built.activity.name, "NetEase Cloud Music");
  assert.equal(built.activity.details, "The Forum");
  assert.equal(built.activity.state, "by MULA");
  assert.equal(built.activity.assets?.large_text, "on Rome");
  assert.equal(
    built.activity.assets?.large_image,
    "https://example.com/art.jpg",
  );
  assert.equal(built.activity.status_display_type, 2);
  assert.deepEqual(built.activity.timestamps, {
    start: NOW - 35_000,
    end: NOW - 35_000 + 180_000,
  });

  // 浏览器隐私过滤
  assert.equal(
    buildDiscordActivity({ ...track, player: "com.google.Chrome" }, settings, {
      nowMs: NOW,
    }),
    null,
  );
  // 关掉隐藏浏览器则放行，且用默认 App ID
  const chrome = buildDiscordActivity(
    { ...track, player: "com.google.Chrome" },
    { ...settings, hideBrowsers: false },
    { nowMs: NOW },
  );
  assert.equal(chrome?.appId, DISCORD_DEFAULT_CLIENT_ID);
  assert.equal(chrome?.activity.name, "Chrome");

  // 暂停时不发时间戳
  const paused = buildDiscordActivity(
    { ...track, playing: false, rate: 0 },
    settings,
    { nowMs: NOW },
  );
  assert.equal(paused?.activity.timestamps, undefined);
});

test("暂停延迟与状态解析", () => {
  assert.equal(pauseClearDelayMs("immediate"), 0);
  assert.equal(pauseClearDelayMs("10s"), 10_000);
  assert.equal(pauseClearDelayMs("30s"), 30_000);
  assert.equal(pauseClearDelayMs("keep"), null);

  assert.equal(readDiscordState(null), undefined);
  const st = readDiscordState({
    settings: { enabled: true },
    status: {
      connected: true,
      connecting: false,
      active: true,
      user: {
        id: "1",
        username: "luca",
        displayName: "Luca",
        avatarUrl: "javascript:alert(1)",
      },
    },
  });
  assert.equal(st?.status.user?.avatarUrl, undefined, "非 https 头像丢掉");
  assert.equal(st?.status.connected, true);
});
