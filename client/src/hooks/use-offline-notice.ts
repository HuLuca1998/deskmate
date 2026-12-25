import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useT } from "../i18n/use-t.ts";
import type { StreamStatus } from "./use-events.ts";

/** 断开多久才提示：重连通常一两秒就好，闪一下不值得打扰 */
const GRACE_MS = 3000;
const TOAST_ID = "deskmate-offline";

/**
 * 和 Deskmate 的连接断了（服务没了、电脑睡过、网页端断网）要明说：以前只是左下角的小点从绿变灰，
 * 别的都照旧，主人以为还能用，发的话、改的设置其实都没出去。断开超过几秒出一条不自己消失的提示，
 * 连回来就收掉并说一声。
 */
export function useOfflineNotice(status: StreamStatus): void {
  const { t } = useT();
  const shown = useRef(false);
  useEffect(() => {
    if (status === "open") {
      if (shown.current) {
        shown.current = false;
        toast.dismiss(TOAST_ID);
        toast.success(t("shell:owner.reconnected"));
      }
      return;
    }
    if (status !== "closed") return;
    const timer = setTimeout(() => {
      shown.current = true;
      toast.error(t("shell:owner.offlineTitle"), {
        id: TOAST_ID,
        description: t("shell:owner.offlineNote"),
        duration: Number.POSITIVE_INFINITY,
      });
    }, GRACE_MS);
    return () => clearTimeout(timer);
  }, [status, t]);
}
