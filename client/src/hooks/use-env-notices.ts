import { useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { createElement, useEffect, useRef } from "react";
import { toast } from "sonner";
import type { EnvironmentView } from "../../../server/src/contract/environment.ts";
import { useT } from "../i18n/use-t.ts";
import { qk } from "../lib/query-keys.ts";
import { jobNotices, noticeStyle } from "./env-notices.ts";

/**
 * 「环境」的任务一开始、一结束就弹提示（同一个任务只占一条提示，跟着状态变）。
 * 看的是缓存里的任务表，不管它是接口回的还是推送来的。只挂在客户端主窗口。
 */
export function useEnvNotices(): void {
  const queryClient = useQueryClient();
  const { t: translate } = useT();
  // useT 每次渲染都给一个新函数：放进 ref，订阅只挂一次
  const tRef = useRef(translate);
  tRef.current = translate;
  useEffect(() => {
    const t = (key: string, params?: Record<string, unknown>) => tRef.current(key, params);
    let last = (queryClient.getQueryData(qk.envTools) as EnvironmentView | undefined)?.jobs;
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.query.queryKey[0] !== qk.envTools[0]) return;
      const view = event.query.state.data as EnvironmentView | undefined;
      if (!view) return;
      const notices = jobNotices(last, view.jobs);
      last = view.jobs;
      for (const n of notices) {
        const name = t(`settings:env.tool.${n.job.tool}.name`);
        const key = `settings:env.notice.${n.kind}.${n.job.action}`;
        const id = `env-job-${n.job.id}`;
        const style = noticeStyle(n.kind);
        const show = style.type === "default" ? toast : toast[style.type];
        show(t(key, { name }), {
          id,
          duration: style.duration,
          // undefined 也要写上：把进行中那条的转圈换回这种提示自带的图标
          icon: style.spinner ? createElement(LoaderCircle, { className: "size-4 animate-spin" }) : undefined,
          description:
            n.kind === "failed"
              ? n.detail === "dependency"
                ? t("settings:env.notice.dependency")
                : n.detail
              : undefined,
        });
      }
    });
  }, [queryClient]);
}
