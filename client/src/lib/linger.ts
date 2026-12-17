/**
 * 「开着就马上开、关了晚一会儿才关」：开关从开变关时，过 keepMs 才真把 set(false) 交出去，
 * 期间又开了就不关。返回收尾函数（取消还没到点的关）。组件库的小样用它（library-app.tsx）。
 */
export function linger(
  on: boolean,
  keepMs: number,
  set: (value: boolean) => void,
  timers: { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void } = {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  },
): () => void {
  if (on) {
    set(true);
    return () => {};
  }
  const handle = timers.set(() => set(false), keepMs);
  return () => timers.clear(handle);
}
