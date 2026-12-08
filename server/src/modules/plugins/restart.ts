/** 十分钟窗口内的重启退避；手动开启或重启时清空。 */
export class RestartPolicy {
  private readonly failures = new Map<string, number[]>();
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

/** 限时收尾：失败和超时均不阻止宿主销毁窗口。 */
export async function settleWithin(
  run: () => Promise<unknown>,
  ms = 3000,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.resolve().then(run),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      }),
    ]);
  } catch {
    // 收尾失败仍然继续停用。
  } finally {
    clearTimeout(timer);
  }
}
