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
