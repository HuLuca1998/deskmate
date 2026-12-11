export { RestartPolicy } from "../../supervisor/restart-policy.ts";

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
