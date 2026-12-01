import { useCallback, useState } from "react";
import { toast } from "sonner";
import { useT } from "../i18n/use-t.ts";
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
  const run = useCallback(
    async (...args: A) => {
      setPending(true);
      try {
        return await action(...args);
      } catch (err) {
        const e = err instanceof ApiError ? err : new ApiError(50000, "err.internal");
        toast.error(t(`messages:${e.msg}`, e.params), {
          description: e.traceId ? t("messages:traceId", { id: e.traceId }) : undefined,
        });
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [action, t],
  );
  return { run, pending };
}
