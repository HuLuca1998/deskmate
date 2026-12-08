import type { OpenSource, OpenTarget } from "../../../server/src/contract/open.ts";

/**
 * 「打开」的目标怎么从外壳走到插件页面（docs/adr-022-打开中介与对话联动.md §3）：
 * 外壳按面板 id 把目标放进来，那个面板的 iframe（plugin-frame.tsx）听着，报过 ready 就 postMessage 进去。
 * 面板刚开、iframe 还没挂上时目标先留着（每个面板只留最后一个），挂上就取走；面板关了就丢掉。
 * follow（agent 顺带碰到的文件）不留：页面没开着就当没发生，不为它攒东西。
 */
export interface OpenDelivery {
  target: OpenTarget;
  source: OpenSource;
}

type Listener = (delivery: OpenDelivery) => void;

const waiting = new Map<string, OpenDelivery>();
const listeners = new Map<string, Listener>();

/** 交给某个页面。返回页面是不是正听着（没听着的 follow 直接丢掉，别的留到它挂上） */
export function sendOpen(page: string, delivery: OpenDelivery): boolean {
  const listener = listeners.get(page);
  if (listener) {
    listener(delivery);
    return true;
  }
  if (delivery.source !== "follow") waiting.set(page, delivery);
  return false;
}

/** 页面的 iframe 挂上时来听：留着的那一个马上给它。同一个页面只有一个在听，后来的顶掉先来的 */
export function listenOpen(page: string, listener: Listener): () => void {
  listeners.set(page, listener);
  const held = waiting.get(page);
  if (held) {
    waiting.delete(page);
    listener(held);
  }
  return () => {
    if (listeners.get(page) === listener) listeners.delete(page);
  };
}

/** 面板关了：留着没送出去的目标不要了 */
export function dropOpen(page: string): void {
  waiting.delete(page);
}
