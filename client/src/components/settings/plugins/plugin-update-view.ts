import type { PluginInfo, StagedPlugin } from "../../../../../server/src/contract/plugins/info.ts";
import type { PluginUpdateCheck } from "../../../../../server/src/contract/plugins/updates.ts";
import type { Translate } from "../../../i18n/use-t.ts";
import type { MarketEntry } from "../../../plugins/plugin-market.ts";
import type { UpdateOutcome } from "../../../plugins/plugin-updates.ts";

/**
 * 插件市场与插件详情页共用的更新状态推导（product.md 第 103 条）：
 * 纯函数，不碰 DOM 和 React，把 checks / busy / reviews / 最近一次结果整理成清晰的视图状态。
 */

export interface FormattedUpdateError {
  message: string;
  traceId?: string;
}

export type CardFeedback =
  | { kind: "updated"; version?: string; commit?: string }
  | { kind: "latest" }
  | { kind: "failed"; error: FormattedUpdateError };

export type PluginUpdateBadge = "updating" | "review" | "update-available" | "updated" | "latest" | "none";

export interface PluginUpdateView {
  installed: boolean;
  version: string | undefined;
  commit: string | undefined;
  shortCommit: string | undefined;
  latestCommit: string | undefined;
  latestShortCommit: string | undefined;
  hasUpdate: boolean;
  busy: boolean;
  review: StagedPlugin | undefined;
  /** 查远端失败（断网、仓库没了）：仅在未处于更新/审批/已发现新版时安静提示 */
  checkError: string | undefined;
  /** 点击更新失败：即使仍有 hasUpdate 也要露出原因，方便主人重试 */
  updateError: FormattedUpdateError | undefined;
  badge: PluginUpdateBadge;
}

export interface MarketUpdateSummary {
  total: number;
  installedCount: number;
  /** 市场里已装且确实落后于远端的插件 id */
  availableIds: string[];
  /** 可直接一键触发更新的 id（排除已经在等审批卡点头的） */
  actionableIds: string[];
  updatingCount: number;
  reviewCount: number;
  checkErrorCount: number;
}

export interface BatchOutcomeSummary {
  installed: number;
  latest: number;
  review: number;
  failed: number;
}

/**
 * 判这个已装插件现在是不是真的有未装上的新版本：
 * 刚装完新版时 qk.plugins 已换成新提交，而 qk.pluginUpdates 可能还在重查，
 * 拿 check.latest 和当前 installed.commit 再核一遍，避免刚更新完闪一下旧的「有新版本」。
 */
export function hasEffectiveUpdate(installed: PluginInfo | undefined, check: PluginUpdateCheck | undefined): boolean {
  if (!installed || !check?.hasUpdate) return false;
  if (check.latest && check.latest === installed.commit) return false;
  return true;
}

interface ApiErrorShape {
  code: number;
  msg: string;
  params?: Record<string, string | number>;
  traceId?: string;
}

function isApiErrorShape(error: unknown): error is ApiErrorShape {
  if (typeof error !== "object" || error === null) return false;
  const r = error as Record<string, unknown>;
  return typeof r.code === "number" && typeof r.msg === "string" && r.msg.length > 0;
}

/** 照 useAction 的口径把更新错误翻成人话；非 ApiError 退回通用内部错误 */
export function formatUpdateError(error: unknown, t: Translate): FormattedUpdateError {
  if (isApiErrorShape(error)) {
    return {
      message: t(`messages:${error.msg}`, error.params),
      ...(typeof error.traceId === "string" && error.traceId ? { traceId: error.traceId } : {}),
    };
  }
  return { message: t("messages:err.internal") };
}

/** 把一次 update / approve 回来的结果合进各卡片的反馈表 */
export function applyUpdateOutcomes(
  prev: ReadonlyMap<string, CardFeedback>,
  outcomes: readonly UpdateOutcome[],
  t: Translate,
): Map<string, CardFeedback> {
  const next = new Map(prev);
  for (const outcome of outcomes) {
    if (outcome.kind === "installed") {
      const found = outcome.list.find((p) => p.manifest.id === outcome.id);
      next.set(outcome.id, {
        kind: "updated",
        version: found?.manifest.version,
        commit: found?.commit,
      });
    } else if (outcome.kind === "latest") {
      next.set(outcome.id, { kind: "latest" });
    } else if (outcome.kind === "review") {
      next.delete(outcome.id);
    } else {
      next.set(outcome.id, { kind: "failed", error: formatUpdateError(outcome.error, t) });
    }
  }
  return next;
}

/** 汇总单张插件卡片的更新展示状态 */
export function resolvePluginUpdateView(input: {
  installed: PluginInfo | undefined;
  check: PluginUpdateCheck | undefined;
  busy: boolean;
  review: StagedPlugin | undefined;
  feedback: CardFeedback | undefined;
}): PluginUpdateView {
  const { installed, check, busy, review, feedback } = input;
  if (!installed) {
    return {
      installed: false,
      version: undefined,
      commit: undefined,
      shortCommit: undefined,
      latestCommit: undefined,
      latestShortCommit: undefined,
      hasUpdate: false,
      busy: false,
      review: undefined,
      checkError: undefined,
      updateError: undefined,
      badge: "none",
    };
  }

  const hasUpdate = hasEffectiveUpdate(installed, check);
  const latestCommit = hasUpdate ? check?.latest : undefined;
  const checkError = !busy && !review && !hasUpdate && check?.error ? check.error : undefined;
  const updateError = !busy && !review && feedback?.kind === "failed" ? feedback.error : undefined;

  let badge: PluginUpdateBadge = "none";
  if (busy) badge = "updating";
  else if (review) badge = "review";
  else if (hasUpdate) badge = "update-available";
  else if (feedback?.kind === "updated") badge = "updated";
  else if (feedback?.kind === "latest") badge = "latest";

  return {
    installed: true,
    version: installed.manifest.version,
    commit: installed.commit,
    shortCommit: installed.commit.slice(0, 7),
    latestCommit,
    latestShortCommit: latestCommit?.slice(0, 7),
    hasUpdate,
    busy,
    review,
    checkError,
    updateError,
    badge,
  };
}

/** 市场顶栏摘要：只统计当前市场清单里的条目，避免一键更新计数和下面卡片对不上 */
export function summarizeMarketUpdates(
  entries: readonly MarketEntry[],
  plugins: readonly PluginInfo[],
  checks: ReadonlyMap<string, PluginUpdateCheck>,
  busy: ReadonlySet<string>,
  reviews: ReadonlyMap<string, StagedPlugin>,
): MarketUpdateSummary {
  const byId = new Map(plugins.map((p) => [p.manifest.id, p]));
  let installedCount = 0;
  let updatingCount = 0;
  let reviewCount = 0;
  let checkErrorCount = 0;
  const availableIds: string[] = [];
  const actionableIds: string[] = [];

  for (const entry of entries) {
    const installed = byId.get(entry.id);
    if (!installed) continue;
    installedCount++;
    const check = checks.get(entry.id);
    const isBusy = busy.has(entry.id);
    const hasReview = reviews.has(entry.id);
    const hasUpdate = hasEffectiveUpdate(installed, check);

    if (isBusy) updatingCount++;
    if (hasReview) reviewCount++;
    if (hasUpdate) {
      availableIds.push(entry.id);
      if (!hasReview) actionableIds.push(entry.id);
    } else if (!isBusy && !hasReview && check?.error) {
      checkErrorCount++;
    }
  }

  return {
    total: entries.length,
    installedCount,
    availableIds,
    actionableIds,
    updatingCount,
    reviewCount,
    checkErrorCount,
  };
}

/** 批量更新后的各类结果计数，给顶栏提示用 */
export function summarizeBatchOutcomes(outcomes: readonly UpdateOutcome[]): BatchOutcomeSummary {
  const summary: BatchOutcomeSummary = { installed: 0, latest: 0, review: 0, failed: 0 };
  for (const o of outcomes) summary[o.kind]++;
  return summary;
}
