import type { Msg, UpdateState } from "../../../../server/src/contract/update-state.ts";
import type { Translate } from "../../i18n/use-t.ts";

/**
 * 「关于与更新」里的纯逻辑：大小格式、更新方案判定、下载与就绪说明。
 * 抽成纯函数方便 node:test 直接测（client/AGENTS.md）。
 */

export type UpdatePlan = "patch" | "full";

export interface ApplySummary {
  /** 要展示的方案类型（小更新 / 完整更新）；无法判断或无需展示时为 null */
  plan: UpdatePlan | null;
  /** 方案小标签文案；与 plan 成对出现 */
  badge: string | null;
  /** 紧随标签后的说明文字 */
  text: string;
}

const MB = 1024 * 1024;

export const mb = (bytes: number): string => `${(bytes / MB).toFixed(1)} MB`;

/** server 交来的一句话（键 + 参数），按 messages 模块翻 */
export function formatUpdateMessage(m: Msg | null, t: Translate): string {
  return m ? t(`messages:${m.key}`, m.params) : "";
}

/** 当前行应展示哪一种更新方案：未开始用 info.next，进行中用 state.plan（小包退整包时会跟着切） */
export function resolveUpdatePlan(state: UpdateState): UpdatePlan | null {
  if (!state.info.canApply) return null;
  const { phase } = state.progress;
  if (phase === "idle") return state.info.next?.plan ?? null;
  if (phase === "failed") return null;
  return state.plan ?? null;
}

/** 更新那一行的标签与说明：开发态、就绪预告、下载进度、安装阶段、出错 */
export function formatApplySummary(state: UpdateState, t: Translate): ApplySummary {
  const { info, progress: p } = state;
  const plan = resolveUpdatePlan(state);
  const badge = plan === "patch" ? t("update:apply.plan.patch") : plan === "full" ? t("update:apply.plan.full") : null;

  if (!info.canApply) {
    return { plan: null, badge: null, text: t("update:apply.dev") };
  }
  if (p.phase === "failed") {
    return {
      plan: null,
      badge: null,
      text: t("update:apply.failed", { error: formatUpdateMessage(p.error, t) }),
    };
  }
  if (p.phase === "downloading" || p.phase === "paused") {
    const size = p.total > 0 ? `${mb(p.downloaded)} / ${mb(p.total)}` : mb(p.downloaded);
    const speed = p.phase === "downloading" && p.speed > 0 ? ` · ${mb(p.speed)}/s` : "";
    const msgText = formatUpdateMessage(p.message, t);
    const text = msgText ? `${msgText} ${size}${speed}` : `${size}${speed}`;
    return { plan, badge, text };
  }
  if (p.phase !== "idle") {
    return { plan, badge, text: formatUpdateMessage(p.message, t) };
  }
  if (info.next) {
    const key = info.next.plan === "patch" ? "update:apply.readyPatch" : "update:apply.readyFull";
    return {
      plan,
      badge,
      text: t(key, { version: info.latestVersion, size: mb(info.next.size) }),
    };
  }
  return {
    plan: null,
    badge: null,
    text: t("update:apply.ready", { version: info.latestVersion }),
  };
}
