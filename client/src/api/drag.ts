import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import type { DragUpdate } from "../../../server/src/contract/drag.ts";
import { request } from "../lib/http.ts";

/**
 * 拖组件时报位置（contract/drag.ts）。最多两个请求同时在路上：一个一个等回话的话，
 * 往返的时间会叠起来，影子一顿一顿的（自查量到过 40ms 的空档）。每次带序号，后发先到的旧移动由主进程丢掉。
 * 排队时只留最新的那次移动；开始、松手、取消从不丢，也要等前面的都到了才发。
 */
const IN_FLIGHT = 2;
const queue: DragUpdate[] = [];
let flying = 0;
let seq = 0;

function pump(): void {
  while (flying < IN_FLIGHT && queue.length > 0) {
    const next = queue[0] as DragUpdate;
    if (next.phase !== "move" && flying > 0) return;
    queue.shift();
    flying++;
    void request(ROUTES.dragReport, { body: next })
      .catch(() => {
        // 丢一次不要紧：主进程那边没了消息 10 秒会自己收场
      })
      .finally(() => {
        flying--;
        pump();
      });
    if (next.phase !== "move") return;
  }
}

export function reportDrag(update: Omit<DragUpdate, "seq">): void {
  if (update.phase === "start") seq = 0;
  const numbered: DragUpdate = { ...update, seq: seq++ };
  const last = queue.at(-1);
  if (numbered.phase === "move" && last?.phase === "move") queue[queue.length - 1] = numbered;
  else queue.push(numbered);
  pump();
}

/** 首页报它现在缩放的倍数：影子到了首页上按它画 */
export function reportScale(scale: number): void {
  void request(ROUTES.dragReportScale, { body: { scale } }).catch(() => {});
}
