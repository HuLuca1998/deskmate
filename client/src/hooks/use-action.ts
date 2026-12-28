import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "../i18n/use-t.ts";
import { actionKey } from "../lib/action-key.ts";
import { dropHangingColon } from "../lib/hanging-colon.ts";
import { ApiError } from "../lib/http.ts";
import { singleFlight } from "../lib/single-flight.ts";

/**
 * 写操作的唯一出口（docs/rules/15-api.md §8，照 live-relay 的 useAction）：
 * 进行中的状态、失败的提示都在这里，页面里不自己写 try/catch 加提示。失败不往外抛。
 */
export function useAction<A extends unknown[], R>(
  action: (...args: A) => Promise<R>,
): { run: (...args: A) => Promise<R | undefined>; pending: boolean } {
  const { t } = useT();
  const [pending, setPending] = useState(false);
  // 还没回来的那些调用：同一件事（参数一样）连点两下只发一次，两下拿到的是同一个结果；
  // 几件不同的事同时在跑时，等它们都回来才算不忙（以前先回来的那个会把「进行中」提前撤掉）
  const running = useRef(singleFlight<R | undefined>()).current;
  const run = useCallback(
    (...args: A) => {
      setPending(true);
      return running.run(
        actionKey(args),
        async () => {
          try {
            return await action(...args);
          } catch (err) {
            const e = err instanceof ApiError ? err : new ApiError(50000, "err.internal");
            // 细节是空的（git 出错了却没在 stderr 说话）时不剩一个悬着的冒号
            toast.error(dropHangingColon(t(`messages:${e.msg}`, e.params)), {
              description: e.traceId ? t("messages:traceId", { id: e.traceId }) : undefined,
            });
            return undefined;
          }
        },
        () => setPending(false),
      );
    },
    [action, t, running],
  );
  return { run, pending };
}
