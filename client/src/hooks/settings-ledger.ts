/**
 * 乐观改设置的记账：界面上显示的 = 服务确认过的最后一份 + 还在路上的改动（按先后叠上去）。
 *
 * 以前每个改动各记一份「我动之前的值」，失败了就改回那一份。可那一份可能是上一个同样没存上的乐观值：
 * 断着线拖滑杆，几个请求接连失败，最后停在一个没存上的值上，界面看着像是改了。
 * 现在失败只是把这一个改动从「在路上」里拿掉，剩下的重新叠在确认过的那份上；全失败了就回到确认过的那份。
 */
export function settingsLedger<T>(apply: (base: T, raw: unknown) => T) {
  let confirmed: T | undefined;
  const pending: unknown[] = [];
  const view = (base: T): T => pending.reduce<T>((acc, raw) => apply(acc, raw), base);
  const drop = (raw: unknown) => {
    const at = pending.indexOf(raw);
    if (at >= 0) pending.splice(at, 1);
  };
  return {
    /** 发出一个改动。cached 是缓存里现在的那份：没有在路上的改动时，它就是确认过的（推送、重取都写在缓存里） */
    begin(cached: T, raw: unknown): T {
      if (pending.length === 0 || confirmed === undefined) confirmed = cached;
      pending.push(raw);
      return view(confirmed);
    },
    /** 这个改动存上了：服务回的那份成了确认过的，还在路上的接着叠上去 */
    saved(raw: unknown, saved: T): T {
      drop(raw);
      confirmed = saved;
      return view(saved);
    },
    /** 这个改动没存上：拿掉它，剩下的叠在确认过的那份上 */
    failed(raw: unknown): T | undefined {
      drop(raw);
      return confirmed === undefined ? undefined : view(confirmed);
    },
  };
}
