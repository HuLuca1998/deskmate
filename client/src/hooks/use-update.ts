import { useCallback, useEffect, useState } from "react";
import { readUpdateState, type UpdateState } from "../../../server/src/contract/update-state.ts";
import type { UpdateControls } from "../components/settings/sections.ts";

/**
 * 更新的状态只在主进程里算（docs/adr-006-版本与更新.md）。页面先取一份，之后等它推；
 * 每次叫它做事也拿回最新的一份。收到的都过一遍 readUpdateState，坏的丢掉。
 */
export function useUpdate(): UpdateControls {
  const [state, setState] = useState<UpdateState | undefined>(undefined);
  const accept = useCallback((raw: unknown) => {
    const next = readUpdateState(raw);
    if (next) setState(next);
  }, []);

  useEffect(() => {
    void window.deskmate.update.get().then(accept);
    return window.deskmate.update.onChange(accept);
  }, [accept]);

  const api = window.deskmate.update;
  const call = (run: () => Promise<unknown>) => () => {
    run().then(accept, (err: unknown) => console.error("update call failed", err));
  };
  return {
    state,
    check: call(api.check),
    apply: call(api.apply),
    pause: call(api.pause),
    discard: call(api.discard),
  };
}
