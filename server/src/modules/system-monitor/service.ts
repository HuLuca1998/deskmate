import type { SystemSnapshot } from "../../contract/system-monitor.ts";
import { MacSystemCollector } from "../../system-monitor/collector.ts";

/**
 * 宿主只读系统资源监控服务（docs/adr-015）：
 * - 按需启停：无订阅者时不跑任何定时器与子进程；
 * - 首个订阅者接入时启动快周期（1.5s）+ 慢周期（5s）与可选 macmon；
 * - 最后一个订阅者断开时立刻释放全部定时器与子进程。
 */
export interface SystemCollectorLike {
  startMacmon(): void;
  stopMacmon(): void;
  collectFast(): Promise<SystemSnapshot>;
  collectSlow(): Promise<void>;
}

const FAST_MS = 1_500;
const SLOW_MS = 5_000;
const CACHE_TTL_MS = 2_000;

export class SystemMonitorService {
  private readonly collector: SystemCollectorLike;
  private readonly listeners = new Set<(s: SystemSnapshot) => void>();
  private latest: SystemSnapshot | undefined;
  private fastTimer: NodeJS.Timeout | undefined;
  private slowTimer: NodeJS.Timeout | undefined;
  private fastBusy = false;
  private slowBusy = false;

  constructor(collector?: SystemCollectorLike) {
    this.collector = collector ?? new MacSystemCollector();
  }

  /** 取最新快照：若 2 秒内刚采过直接复返，否则现采一次 */
  async snapshot(): Promise<SystemSnapshot> {
    if (this.latest && Date.now() - this.latest.timestampMs < CACHE_TTL_MS) {
      return this.latest;
    }
    if (!this.latest) {
      await this.collector.collectSlow();
    }
    const next = await this.collector.collectFast();
    this.latest = next;
    return next;
  }

  /** 订阅系统资源快照推送；返回取消订阅函数 */
  subscribe(fn: (s: SystemSnapshot) => void): () => void {
    this.listeners.add(fn);
    if (this.latest) fn(this.latest);
    if (this.listeners.size === 1) this.startLoop();
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0) this.stop();
    };
  }

  stop(): void {
    clearInterval(this.fastTimer);
    clearInterval(this.slowTimer);
    this.fastTimer = undefined;
    this.slowTimer = undefined;
    this.collector.stopMacmon();
  }

  private startLoop(): void {
    this.collector.startMacmon();
    void this.tickSlow().then(() => this.tickFast());
    this.fastTimer = setInterval(() => void this.tickFast(), FAST_MS);
    this.slowTimer = setInterval(() => void this.tickSlow(), SLOW_MS);
    this.fastTimer.unref();
    this.slowTimer.unref();
  }

  private async tickFast(): Promise<void> {
    if (this.fastBusy || this.listeners.size === 0) return;
    this.fastBusy = true;
    try {
      const snap = await this.collector.collectFast();
      this.latest = snap;
      for (const fn of this.listeners) fn(snap);
    } catch {
      // 单次采样失败静默跳过，下个周期继续
    } finally {
      this.fastBusy = false;
    }
  }

  private async tickSlow(): Promise<void> {
    if (this.slowBusy || this.listeners.size === 0) return;
    this.slowBusy = true;
    try {
      await this.collector.collectSlow();
    } catch {
      // 忽略单次慢采样失败
    } finally {
      this.slowBusy = false;
    }
  }
}
