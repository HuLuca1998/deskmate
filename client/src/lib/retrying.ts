/**
 * 没成就隔一会儿再试：waits 是每次重试前等多久（毫秒），都试完还不成就把最后一次的错抛出去。
 * sleep 可以换掉（测试用）
 */
export async function retrying<T>(
  fn: () => Promise<T>,
  waits: readonly number[],
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const wait = waits[i];
      if (wait === undefined) throw err;
      await sleep(wait);
    }
  }
}
