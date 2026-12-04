import { useSyncExternalStore } from "react";
import type { JobRequest, ToolId } from "../../../../../server/src/contract/environment.ts";

/**
 * 「环境」页里几张卡共用的一点状态：勾了哪几项要装、要不要弹「先看命令」的确认框。
 * 设置里每一项是单独画的（为了能被搜索到），所以放在这里，不放某一个组件里。
 */

interface State {
  selected: ReadonlySet<ToolId>;
  /** 等主人确认的一批 */
  confirm?: JobRequest[];
}

let state: State = { selected: new Set() };
const subs = new Set<() => void>();
const set = (next: State) => {
  state = next;
  for (const cb of subs) cb();
};

export const envStore = {
  get: (): State => state,
  subscribe(cb: () => void): () => void {
    subs.add(cb);
    return () => subs.delete(cb);
  },
  toggle(id: ToolId): void {
    const selected = new Set(state.selected);
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    set({ ...state, selected });
  },
  clear(): void {
    set({ ...state, selected: new Set() });
  },
  ask(requests: JobRequest[]): void {
    if (requests.length > 0) set({ ...state, confirm: requests });
  },
  close(): void {
    set({ ...state, confirm: undefined });
  },
};

export function useEnvStore(): State {
  return useSyncExternalStore(envStore.subscribe, envStore.get);
}
