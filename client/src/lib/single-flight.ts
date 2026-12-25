/**
 * 同一件事（key 一样）还没回来时再来一次：不重发，两次拿到同一个结果。useAction 用它防连点。
 *
 * 先登记、再开跑：fn 要是同步就抛了（或者当场就回来了），收尾会先于登记跑完，
 * 这一项就永远留在表里——之后同样参数的调用拿到的全是那一次的结果，再也发不出去。
 */
export function singleFlight<R>() {
  const running = new Map<string, Promise<R>>();
  return {
    /** fn 当场被调用（不推迟）；它结束（成、败、同步抛）后这一项才拿掉，这时表空了就叫 onIdle */
    run(key: string, fn: () => Promise<R>, onIdle?: () => void): Promise<R> {
      const same = running.get(key);
      if (same) return same;
      let settle!: (value: Promise<R>) => void;
      const going = new Promise<R>((resolve) => {
        settle = resolve;
      });
      running.set(key, going);
      const done = () => {
        running.delete(key);
        if (running.size === 0) onIdle?.();
      };
      let started: Promise<R>;
      try {
        started = fn();
      } catch (err) {
        started = Promise.reject(err);
      }
      settle(
        started.then(
          (value) => {
            done();
            return value;
          },
          (err) => {
            done();
            throw err;
          },
        ),
      );
      return going;
    },
    get size(): number {
      return running.size;
    },
  };
}
