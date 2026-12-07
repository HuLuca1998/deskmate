/** 可注入的时钟和定时器，避免测试依赖实际时间。 */
export interface RefreshOptions {
  debounceMs?: number;
  maxWaitMs?: number;
  run: () => Promise<void>;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}
/** 尾随防抖、最大等待和单飞的刷新节奏。 */
export class RefreshScheduler {
  private o: RefreshOptions;
  private timer: unknown;
  private first: number | undefined;
  private last = 0;
  private running = false;
  private disposed = false;
  constructor(o: RefreshOptions) {
    this.o = o;
  }
  private now() {
    return (this.o.now ?? Date.now)();
  }
  private clear() {
    if (this.timer !== undefined) {
      if (this.o.clearTimer) this.o.clearTimer(this.timer);
      else clearTimeout(this.timer as ReturnType<typeof setTimeout>);
      this.timer = undefined;
    }
  }
  /** 标记一次尚未处理的刷新请求。 */
  poke(): void {
    if (this.disposed) return;
    const now = this.now();
    this.first ??= now;
    this.last = now;
    if (!this.running) this.schedule();
  }
  private schedule() {
    this.clear();
    const now = this.now();
    const due = Math.min(
      this.last + (this.o.debounceMs ?? 300),
      (this.first ?? now) + (this.o.maxWaitMs ?? 1000),
    );
    this.timer = (this.o.setTimer ?? setTimeout)(
      () => {
        this.timer = undefined;
        void this.flush();
      },
      Math.max(0, due - now),
    );
  }
  private async flush() {
    if (this.disposed || this.running) return;
    this.first = undefined;
    this.running = true;
    try {
      await this.o.run();
    } catch {
      /* 刷新失败由调用方记录，仍允许下一轮。 */
    } finally {
      this.running = false;
      if (!this.disposed && this.first !== undefined) this.schedule();
    }
  }
  /** 停止所有后续调度；正在执行的任务由调用方管理。 */
  dispose(): void {
    this.disposed = true;
    this.clear();
    this.first = undefined;
  }
}
