import { useState } from "react";
import type { PluginInfo } from "../../../../../server/src/contract/plugins/info.ts";
import { usePluginUpdates } from "../../../hooks/use-plugin-updates.ts";
import { useT } from "../../../i18n/use-t.ts";
import { notifyBatchOutcomes, notifySingleOutcome } from "./plugin-update-feedback.tsx";
import {
  applyUpdateOutcomes,
  type CardFeedback,
  type PluginUpdateView,
  resolvePluginUpdateView,
} from "./plugin-update-view.ts";

/**
 * 插件更新的一套动作（插件详情、已装列表、插件市场共用，product.md 第 103 条）：
 * 更新一个、全部更新、批准多要的权限；每个插件上一次的结果记在 feedback 里，卡片上的错误条从这里取。
 */
export function usePluginUpdateFlow() {
  const { t } = useT();
  const updates = usePluginUpdates();
  const [feedback, setFeedback] = useState<ReadonlyMap<string, CardFeedback>>(() => new Map());

  const clearFeedback = (ids: readonly string[]) => {
    setFeedback((prev) => {
      const next = new Map(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
  };

  return {
    updates,
    clearFeedback,
    /** 这个插件现在该显示成什么（徽标、错误条、审批卡） */
    viewOf: (id: string, installed: PluginInfo | undefined): PluginUpdateView =>
      resolvePluginUpdateView({
        installed,
        check: updates.checks.get(id),
        busy: updates.busy.has(id),
        review: updates.reviews.get(id),
        feedback: feedback.get(id),
      }),
    async updateOne(id: string, name: string): Promise<void> {
      clearFeedback([id]);
      const outcomes = await updates.update([id]);
      const first = outcomes[0];
      if (!first) return;
      setFeedback((prev) => applyUpdateOutcomes(prev, outcomes, t));
      notifySingleOutcome(first, name, t);
    },
    async updateAll(ids: readonly string[]): Promise<void> {
      if (ids.length === 0) return;
      clearFeedback(ids);
      const outcomes = await updates.update(ids);
      if (outcomes.length === 0) return;
      setFeedback((prev) => applyUpdateOutcomes(prev, outcomes, t));
      notifyBatchOutcomes(outcomes, t);
    },
    async approve(id: string, name: string): Promise<void> {
      clearFeedback([id]);
      const outcome = await updates.approve(id);
      setFeedback((prev) => applyUpdateOutcomes(prev, [outcome], t));
      notifySingleOutcome(outcome, name, t);
    },
  };
}
