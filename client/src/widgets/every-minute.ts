/** 每到整分钟叫一次 notify；问候只看到分钟，没必要每秒重画。返回停止的函数 */
export function everyMinute(notify: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    const now = new Date();
    const wait = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
    timer = setTimeout(() => {
      notify();
      schedule();
    }, wait + 20);
  };
  schedule();
  return () => clearTimeout(timer);
}

interface VisibilityDoc {
  visibilityState?: string;
  addEventListener?(type: string, fn: () => void): void;
  removeEventListener?(type: string, fn: () => void): void;
}

/** 每到整秒叫一次 notify（时钟秒级显示用，product.md 第 85 条）；页面不可见时暂停定时，恢复可见立即补刷 */
export function everySecond(notify: () => void): () => void {
  const doc = (globalThis as { document?: VisibilityDoc }).document;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const schedule = () => {
    if (stopped || doc?.visibilityState === "hidden") return;
    const wait = 1000 - (Date.now() % 1000);
    timer = setTimeout(() => {
      if (stopped) return;
      notify();
      schedule();
    }, wait + 15);
  };
  const onVisible = () => {
    clearTimeout(timer);
    if (doc?.visibilityState === "visible") {
      notify();
      schedule();
    }
  };
  doc?.addEventListener?.("visibilitychange", onVisible);
  schedule();
  return () => {
    stopped = true;
    clearTimeout(timer);
    doc?.removeEventListener?.("visibilitychange", onVisible);
  };
}
