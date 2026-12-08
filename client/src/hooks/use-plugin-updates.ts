import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import type { PluginInfo, StagedPlugin } from "../../../server/src/contract/plugins/info.ts";
import type { PluginUpdateCheck } from "../../../server/src/contract/plugins/updates.ts";
import { checkPluginUpdates, installPlugin, upgradePlugin } from "../api/plugins.ts";
import { qk } from "../lib/query-keys.ts";
import { type UpdateOutcome, updateMany } from "../plugins/plugin-updates.ts";
import { usePlugins } from "./use-plugins.ts";

/** 查一次远端能管多久：打开插件市场时用，不必每次切过来都问 GitHub */
const STALE_MS = 5 * 60_000;

/**
 * 插件市场里的「已装版本、有没有新版本、一键更新」（product.md 第 103 条）。
 * 更新的判定和顺序在 plugins/plugin-updates.ts；这里只管缓存、正在更新哪些、哪些在等主人点头。
 */
export function usePluginUpdates(): {
  /** 按插件 id 查：有没有新版本、远端最新提交、没查到的原因 */
  checks: ReadonlyMap<string, PluginUpdateCheck>;
  checking: boolean;
  /** 重新问一遍远端 */
  recheck(): void;
  /** 有新版本的已装插件 */
  available: readonly string[];
  /** 正在更新的 */
  busy: ReadonlySet<string>;
  /** 多要了东西、在等主人在审批卡上点头的 */
  reviews: ReadonlyMap<string, StagedPlugin>;
  /** 更新这些（不传就是全部有新版本的）；回每一个的结果，界面据此提示 */
  update(ids?: readonly string[]): Promise<UpdateOutcome[]>;
  /** 主人在审批卡上点了头 */
  approve(id: string): Promise<UpdateOutcome>;
  /** 主人不要这次更新 */
  dismiss(id: string): void;
} {
  const queryClient = useQueryClient();
  const { plugins } = usePlugins();
  const { data, isFetching, refetch } = useQuery({
    queryKey: qk.pluginUpdates,
    queryFn: checkPluginUpdates,
    staleTime: STALE_MS,
  });
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [reviews, setReviews] = useState<ReadonlyMap<string, StagedPlugin>>(new Map());

  const checks = useMemo(() => new Map((data ?? []).map((c) => [c.id, c])), [data]);
  const installedIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);
  const available = useMemo(
    () => (data ?? []).filter((c) => c.hasUpdate && installedIds.has(c.id)).map((c) => c.id),
    [data, installedIds],
  );

  const settle = useCallback(
    (outcomes: UpdateOutcome[]) => {
      const lists = outcomes.flatMap((o) => (o.kind === "installed" ? [o.list] : []));
      const last = lists.at(-1);
      if (last) queryClient.setQueryData<PluginInfo[]>(qk.plugins, last);
      setReviews((prev) => {
        const next = new Map(prev);
        for (const o of outcomes) {
          if (o.kind === "review") next.set(o.id, o.staged);
          else next.delete(o.id);
        }
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: qk.pluginUpdates });
    },
    [queryClient],
  );

  const mark = useCallback((ids: readonly string[], on: boolean) => {
    setBusy((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const update = useCallback(
    async (ids?: readonly string[]) => {
      const targets = (ids ?? available).filter((id) => !busy.has(id));
      if (targets.length === 0) return [];
      mark(targets, true);
      try {
        const outcomes = await updateMany(targets, {
          upgrade: upgradePlugin,
          install: installPlugin,
          installedCommit: (id) => plugins.find((p) => p.manifest.id === id)?.commit,
        });
        settle(outcomes);
        return outcomes;
      } finally {
        mark(targets, false);
      }
    },
    [available, busy, mark, plugins, settle],
  );

  const approve = useCallback(
    async (id: string): Promise<UpdateOutcome> => {
      const staged = reviews.get(id);
      if (!staged) return { id, kind: "failed", error: new Error("no pending review") };
      mark([id], true);
      try {
        const outcome: UpdateOutcome = { id, kind: "installed", list: await installPlugin(staged.token) };
        settle([outcome]);
        return outcome;
      } catch (error) {
        // token 过期、来源变了之类：收掉这张卡，主人再点更新会重新拉
        setReviews((prev) => {
          const next = new Map(prev);
          next.delete(id);
          return next;
        });
        return { id, kind: "failed", error };
      } finally {
        mark([id], false);
      }
    },
    [mark, reviews, settle],
  );

  const dismiss = useCallback((id: string) => {
    setReviews((prev) => {
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  return {
    checks,
    checking: isFetching,
    recheck: () => void refetch(),
    available,
    busy,
    reviews,
    update,
    approve,
    dismiss,
  };
}
