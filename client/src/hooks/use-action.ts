import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";
import { useT } from "../i18n/use-t.ts";
import { actionKey } from "../lib/action-key.ts";
import { ApiError } from "../lib/http.ts";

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
  const running = useRef(new Map<string, Promise<R | undefined>>());
  const run = useCallback(
    (...args: A) => {
      const key = actionKey(args);
      const same = running.current.get(key);
      if (same) return same;
      setPending(true);
      const going = (async () => {
        try {
          return await action(...args);
        } catch (err) {
          const e = err instanceof ApiError ? err : new ApiError(50000, "err.internal");
          toast.error(t(`messages:${e.msg}`, e.params), {
            description: e.traceId ? t("messages:traceId", { id: e.traceId }) : undefined,
          });
          return undefined;
        } finally {
          running.current.delete(key);
          if (running.current.size === 0) setPending(false);
        }
      })();
      running.current.set(key, going);
      return going;
    },
    [action, t],
  );
  return { run, pending };
}
