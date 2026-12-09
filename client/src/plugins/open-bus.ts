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

/**
 * 一个 iframe 的发件箱：页面报 ready 之前到的留最后一个；发出去的要等页面回一声「收到」才算数。
 * 没回的那个，页面下次报 ready 时再发一遍——面板被挪到别的组时 iframe 会整页重载，
 * 这时发进去的目标落在正在卸掉的旧页面上，新页面只会开它自己的默认内容（2026-12-09 真客户端自查发现）。
 */
export function openOutbox(post: (delivery: OpenDelivery) => void) {
  let waiting: OpenDelivery | undefined;
  let ready = false;
  const flush = () => {
    if (ready && waiting) post(waiting);
  };
  return {
    send(delivery: OpenDelivery): void {
      waiting = delivery;
      flush();
    },
    /** 页面（重新）就绪 */
    ready(): void {
      ready = true;
      flush();
    },
    /** 页面说收到了 */
    received(): void {
      waiting = undefined;
    },
  };
}
