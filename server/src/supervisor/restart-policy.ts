/**
 * 掉线自动重启的退避（adr-021 §5、adr-030 §9）：插件后台和 MCP 下游共用。
 * 十分钟里第 1、2、3 次出错分别等 1 秒、5 秒、30 秒再起，第 4 次不再起、等主人；手动开启或重启时清空。
 */
export class RestartPolicy {
  private readonly failures = new Map<string, number[]>();
  /** 记一次出错，回该等多少毫秒再起；null 是别再起了 */
  record(id: string, now: number): number | null {
    const recent = (this.failures.get(id) ?? []).filter(
      (at) => now - at <= 600_000,
    );
    recent.push(now);
    this.failures.set(id, recent);
    return [1000, 5000, 30000][recent.length - 1] ?? null;
  }
  reset(id: string): void {
    this.failures.delete(id);
  }
}
