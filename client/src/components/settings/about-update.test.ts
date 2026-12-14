import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { IDLE_PROGRESS, msg, type UpdateState } from "../../../../server/src/contract/update-state.ts";
import type { Translate } from "../../i18n/use-t.ts";
import { formatApplySummary, mb, resolveUpdatePlan } from "./about-update.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const localesDir = path.resolve(here, "../../i18n/locales");

/** 用真实词条表构造翻译函数，顺便验证中英插值结果 */
function loadTranslator(lang: "zh-CN" | "en-US"): Translate {
  const namespaces: Record<string, Record<string, unknown>> = {
    update: JSON.parse(fs.readFileSync(path.join(localesDir, lang, "update.json"), "utf8")),
    messages: JSON.parse(fs.readFileSync(path.join(localesDir, lang, "messages.json"), "utf8")),
  };
  return (fullKey, params = {}) => {
    const [ns = "", keyPath = ""] = fullKey.split(":");
    let cur: unknown = namespaces[ns];
    for (const part of keyPath.split(".")) {
      cur = cur && typeof cur === "object" ? (cur as Record<string, unknown>)[part] : undefined;
    }
    assert.equal(typeof cur, "string", `缺少词条 ${lang}/${fullKey}`);
    return (cur as string).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name] ?? ""));
  };
}

const zh = loadTranslator("zh-CN");
const en = loadTranslator("en-US");

function makeState(
  over: {
    info?: Partial<UpdateState["info"]>;
    progress?: Partial<UpdateState["progress"]>;
    plan?: UpdateState["plan"];
  } = {},
): UpdateState {
  const { info, progress, ...rest } = over;
  return {
    info: {
      currentVersion: "0.3.5",
      repo: "deskmate-test/deskmate",
      latestVersion: "99.0.0",
      hasUpdate: true,
      next: { plan: "patch", size: 3_663_523 },
      pending: [],
      pendingMore: 0,
      checkedAt: "2026-12-14T00:00:00.000Z",
      checkError: null,
      canApply: true,
      checking: false,
      ...info,
    },
    progress: {
      ...IDLE_PROGRESS,
      ...progress,
    },
    ...rest,
  };
}

test("mb：按 MiB 保留一位小数", () => {
  assert.equal(mb(3_663_523), "3.5 MB");
  assert.equal(mb(124_940_235), "119.2 MB");
  assert.equal(mb(0), "0.0 MB");
});

test("就绪态（idle）：按 next 预告小更新 / 完整更新与大小，next 为 null 时照旧", () => {
  const patchZh = formatApplySummary(makeState({ info: { next: { plan: "patch", size: 3_663_523 } } }), zh);
  assert.equal(patchZh.plan, "patch");
  assert.equal(patchZh.badge, "小更新");
  assert.match(patchZh.text, /99\.0\.0/);
  assert.match(patchZh.text, /3\.5 MB/);

  const fullZh = formatApplySummary(makeState({ info: { next: { plan: "full", size: 124_940_235 } } }), zh);
  assert.equal(fullZh.plan, "full");
  assert.equal(fullZh.badge, "完整更新");
  assert.match(fullZh.text, /99\.0\.0/);
  assert.match(fullZh.text, /119\.2 MB/);
  assert.match(fullZh.text, /整个应用/, "完整更新说人话，不说「运行时」");

  const patchEn = formatApplySummary(makeState({ info: { next: { plan: "patch", size: 3_663_523 } } }), en);
  assert.equal(patchEn.plan, "patch");
  assert.equal(patchEn.badge, "Small update");
  assert.match(patchEn.text, /99\.0\.0.*3\.5 MB/);

  const fullEn = formatApplySummary(makeState({ info: { next: { plan: "full", size: 124_940_235 } } }), en);
  assert.equal(fullEn.plan, "full");
  assert.equal(fullEn.badge, "Full update");
  assert.match(fullEn.text, /99\.0\.0.*119\.2 MB/);

  const noneZh = formatApplySummary(makeState({ info: { next: null } }), zh);
  assert.equal(noneZh.plan, null);
  assert.equal(noneZh.badge, null);
  assert.equal(noneZh.text, "下载 99.0.0 并替换现在这一版，装好后应用会自动重启。");
});

test("下载中与暂停：用 state.plan 区分当前所下方案，小包退回整包时跟着切", () => {
  const downloadingPatch = formatApplySummary(
    makeState({
      plan: "patch",
      progress: {
        phase: "downloading",
        version: "99.0.0",
        downloaded: 1_572_864,
        total: 3_663_523,
        speed: 2_621_440,
        message: msg("update.progress.downloading"),
      },
    }),
    zh,
  );
  assert.equal(downloadingPatch.plan, "patch");
  assert.equal(downloadingPatch.badge, "小更新");
  assert.equal(downloadingPatch.text, "正在下载…… 1.5 MB / 3.5 MB · 2.5 MB/s");

  // 预告是小更新，但下载中途小包失败退回整包：必须听 state.plan（full），不能仍显示 patch
  const fallbackFull = formatApplySummary(
    makeState({
      info: { next: { plan: "patch", size: 3_663_523 } },
      plan: "full",
      progress: {
        phase: "downloading",
        version: "99.0.0",
        downloaded: 10_485_760,
        total: 124_940_235,
        speed: 0,
        message: msg("update.progress.fallbackFull"),
      },
    }),
    zh,
  );
  assert.equal(fallbackFull.plan, "full");
  assert.equal(fallbackFull.badge, "完整更新");
  assert.equal(fallbackFull.text, "小包更新失败，改为下载整包…… 10.0 MB / 119.2 MB");

  // 暂停时不显示速度，仍保留 state.plan
  const paused = formatApplySummary(
    makeState({
      plan: "patch",
      progress: {
        phase: "paused",
        version: "99.0.0",
        downloaded: 2_097_152,
        total: 3_663_523,
        speed: 1_048_576,
        message: msg("update.progress.paused"),
      },
    }),
    zh,
  );
  assert.equal(paused.plan, "patch");
  assert.equal(paused.badge, "小更新");
  assert.equal(paused.text, "已暂停，再点一次接着下 2.0 MB / 3.5 MB");

  // 老服务没有 plan 字段时不乱猜
  const legacy = formatApplySummary(
    makeState({
      info: { next: { plan: "patch", size: 3_663_523 } },
      progress: {
        phase: "downloading",
        version: "99.0.0",
        downloaded: 1_048_576,
        total: 0,
        speed: 0,
        message: msg("update.progress.downloading"),
      },
    }),
    zh,
  );
  assert.equal(legacy.plan, null);
  assert.equal(legacy.badge, null);
  assert.equal(legacy.text, "正在下载…… 1.0 MB");
});

test("解包/安装、开发态、失败态：plan 判定与文案互不串扰", () => {
  const unpacking = formatApplySummary(
    makeState({
      plan: "full",
      progress: { phase: "unpacking", message: msg("update.progress.unpacking") },
    }),
    zh,
  );
  assert.equal(unpacking.plan, "full");
  assert.equal(unpacking.badge, "完整更新");
  assert.equal(unpacking.text, "正在解包……");

  const dev = formatApplySummary(makeState({ info: { canApply: false } }), zh);
  assert.equal(dev.plan, null);
  assert.equal(dev.badge, null);
  assert.match(dev.text, /开发版/);

  const failed = formatApplySummary(
    makeState({
      plan: "patch",
      progress: { phase: "failed", error: msg("err.update.checksum") },
    }),
    zh,
  );
  assert.equal(failed.plan, null);
  assert.equal(failed.badge, null);
  assert.match(failed.text, /SHA-256/);
  assert.equal(resolveUpdatePlan(makeState({ plan: "patch", progress: { phase: "failed" } })), null);
});
