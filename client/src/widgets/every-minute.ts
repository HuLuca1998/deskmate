/** 每到整分钟叫一次 notify；时钟、问候都只看到分钟，没必要每秒重画。返回停止的函数 */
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
