import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";

/** 截图用完多久之后回收：连着开合几次只回收一次 */
export const IDLE_GC_MS = 2_000;

let gc: (() => void) | undefined;

/** 主进程做一次完整的垃圾回收 */
function collect(): void {
  if (!gc) {
    setFlagsFromString("--expose_gc");
    gc = runInNewContext("gc") as () => void;
  }
  gc();
}

/**
 * 截图（webContents.capturePage）的位图在 V8 外面，V8 不知道它有多大，平时不急着回收：
 * 实测关 6 次客户端、截 6 张 1240×800 的图，主进程多占 24 MB，一直不还；手动回收一次就回去了（adr-035 补记 2026-12-18）。
 * 返回的函数每截一次调一下，最后一次之后 delayMs 回收一次。
 */
export function idleGc(
  delayMs = IDLE_GC_MS,
  run: () => void = collect,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(run, delayMs);
    timer.unref?.();
  };
}
