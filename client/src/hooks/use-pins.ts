import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { listPins, pinPanel, unpinPanel } from "../api/pins.ts";
import { qk } from "../lib/query-keys.ts";
import { useAction } from "./use-action.ts";

export interface Pins {
  /** 现在固定在桌面上的面板 */
  pinned: readonly string[];
  /** 拿出去成置顶小窗口；已经固定着的，把那个小窗口叫到前面 */
  pin(panel: string): void;
  /** 放回客户端 */
  unpin(panel: string): void;
}

/** 固定到桌面（product.md 第 59 条）。别的窗口、命令行改的经推送 pins.changed 写进缓存（useEvents） */
export function usePins(): Pins {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: qk.pins, queryFn: listPins, staleTime: Number.POSITIVE_INFINITY });
  const save = useCallback(
    (next: string[] | undefined) => {
      if (next) queryClient.setQueryData(qk.pins, next);
    },
    [queryClient],
  );
  const pinAction = useAction(pinPanel);
  const unpinAction = useAction(unpinPanel);
  return {
    pinned: data ?? [],
    pin: (panel) => void pinAction.run(panel).then(save),
    unpin: (panel) => void unpinAction.run(panel).then(save),
  };
}
