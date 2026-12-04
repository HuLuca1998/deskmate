/**
 * 版面整体在动（菜单换档：分栏宽度每一帧都在变，08-motion §1 的例外）的这一段时间里，
 * 重排很贵的东西（插件的 iframe 页面）先把宽度钉住，到位后再放开。
 * 不钉的话插件页面每一帧都跟着重排，换档掉 4～7 帧到 27ms（2026-12-01 审查实测，钉住后 0 慢帧）。
 */
export type LayoutMotion =
  /** 开始动：内容面板最多会变宽多少（菜单变窄时为正）；钉成起止两个宽度里大的那个 */
  { moving: true; grow: number } | { moving: false };

const listeners = new Set<(motion: LayoutMotion) => void>();

export const layoutMotion = {
  start(grow: number): void {
    for (const listen of listeners) listen({ moving: true, grow: Math.max(0, grow) });
  },
  end(): void {
    for (const listen of listeners) listen({ moving: false });
  },
  /** 有没有人在听（版面里开着插件页面） */
  listening(): boolean {
    return listeners.size > 0;
  },
  subscribe(listen: (motion: LayoutMotion) => void): () => void {
    listeners.add(listen);
    return () => listeners.delete(listen);
  },
};

/** 钉宽要用到的那点 DOM：用鸭子类型，测试里不用浏览器 */
interface Pinned {
  readonly offsetWidth: number;
  style: { width: string };
}
interface Clip {
  style: { overflow: string };
}

/**
 * 版面在动的这一段把 el 的宽度钉成起止两个宽度里大的那个（现在的宽度 + 最多变宽多少），clip 裁掉多出来的；
 * 到位后放开，el 里的东西只在最后重排一次。el 没画出来（宽度 0，比如没在前台的面板）就不钉。返回取消订阅。
 */
export function pinWidth(el: Pinned, clip: Clip | null | undefined): () => void {
  let saved: string | undefined;
  let pinned = false;
  return layoutMotion.subscribe((motion) => {
    if (motion.moving) {
      if (pinned || el.offsetWidth === 0) return;
      el.style.width = `${el.offsetWidth + motion.grow}px`;
      pinned = true;
      if (clip && saved === undefined) {
        saved = clip.style.overflow;
        clip.style.overflow = "hidden";
      }
      return;
    }
    if (pinned) el.style.width = "";
    pinned = false;
    if (clip && saved !== undefined) clip.style.overflow = saved;
    saved = undefined;
  });
}
