import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { Folded } from "../../../../server/src/contract/chat/fold.ts";
import { revealIndex } from "./chat-bus.ts";
import { keepFollowing } from "./chat-panels.ts";

const PAGE = 80;

/** 对话消息列表的滚动、自动跟底与分页加载（只画最后一段，向上翻再补） */
export function useFeed(folded: Folded | undefined) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  // 对话的正文可能晚一步才挂上（放在工作台里时由 dockview 画）：挂上了再接滚动和大小的监听
  const [mounted, setMounted] = useState(false);
  const attach = useCallback((node: HTMLDivElement | null) => {
    scroller.current = node;
    setMounted(node !== null);
  }, []);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [limit, setLimit] = useState(PAGE);
  /** 打开时已有的条目不播入场 */
  const initial = useRef<Set<string>>(undefined);
  if (folded && !initial.current) initial.current = new Set(folded.items.map((i) => i.key));

  /** 滚了或长了以后重新判断跟不跟着底（判断规则在 keepFollowing） */
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  /** 主人主动往上滚（滚轮 / 触摸 / 滚动条 / 翻页键）的有效窗口，防止折叠收起期间屏蔽真滚动 */
  const userScrollUpUntil = useRef(0);
  const markUserScrollUp = useCallback(() => {
    userScrollUpUntil.current = performance.now() + 250;
  }, []);
  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    // 跟到底的位置马上记下：滚动事件到之前主人往上翻一点，也认得出是往上翻
    lastTop.current = el.scrollTop;
    lastHeight.current = el.scrollHeight;
  }, []);
  const recheck = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const collapsing = Boolean(content.current?.querySelector('[data-slot="collapse-panel"][data-ending-style]'));
    const layoutShrinking = collapsing || el.scrollHeight < lastHeight.current;
    const userScrollUp = performance.now() < userScrollUpUntil.current;
    const next = keepFollowing(stick.current, lastTop.current, el, { layoutShrinking, userScrollUp });
    stick.current = next;
    if (next && layoutShrinking && el.scrollHeight - el.scrollTop - el.clientHeight >= 1) {
      el.scrollTop = el.scrollHeight;
    }
    lastTop.current = el.scrollTop;
    lastHeight.current = el.scrollHeight;
    setAtBottom(stick.current);
  }, []);
  const loaded = folded !== undefined;
  useLayoutEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner || !loaded || !mounted) return;
    toBottom();
    // 不跟着底时内容缩到一屏放得下（收起卡片），也算回到底上
    const ro = new ResizeObserver(() => (stick.current ? toBottom() : recheck()));
    ro.observe(el);
    ro.observe(inner);
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) markUserScrollUp();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.clientX >= el.getBoundingClientRect().left + el.clientWidth) markUserScrollUp();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home") markUserScrollUp();
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchmove", markUserScrollUp, { passive: true });
    el.addEventListener("pointerdown", onPointerDown, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", markUserScrollUp);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("keydown", onKeyDown);
    };
  }, [toBottom, recheck, markUserScrollUp, loaded, mounted]);

  /**
   * 往上补一页时记下离底多远，补完把位置按长出来的高度补回去（找茬 C02）：浏览器的滚动锚定在 scrollTop 为 0 时不起作用，
   * 200 轮的对话补一页会从 long 177 跳到 long 149；停在 0 上还不会再触发滚动，下一页也补不出来。
   */
  const fromBottom = useRef<number | null>(null);
  const onScroll = () => {
    recheck();
    const el = scroller.current;
    const top = el?.scrollTop ?? Number.POSITIVE_INFINITY;
    if (el && top < 300 && folded && limit < folded.items.length && fromBottom.current === null) {
      fromBottom.current = el.scrollHeight - el.scrollTop;
      setLimit((l) => l + PAGE);
    }
  };
  useLayoutEffect(() => {
    const el = scroller.current;
    const keep = fromBottom.current;
    if (!el || keep === null || limit === PAGE) return;
    fromBottom.current = null;
    el.scrollTop = el.scrollHeight - keep;
    lastTop.current = el.scrollTop;
    lastHeight.current = el.scrollHeight;
  }, [limit]);
  const follow = () => {
    stick.current = true;
    setAtBottom(true);
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  };
  /** 滚到一处（插件视图的「在对话里看」）：不再跟着底；还没画出来的先补够页数，画好了再滚 */
  const target = useRef<string | null>(null);
  const [asked, setAsked] = useState(0);
  const latest = useRef(folded);
  latest.current = folded;
  const reveal = useCallback((at: { t: number; id?: string }) => {
    const now = latest.current;
    const i = now ? revealIndex(now, at) : -1;
    const item = now?.items[i];
    if (!now || !item) return false;
    stick.current = false;
    target.current = item.key;
    setLimit((l) => Math.max(l, now.items.length - i + 5));
    setAsked((n) => n + 1);
    return true;
  }, []);
  useLayoutEffect(() => {
    const key = target.current;
    if (asked === 0 || key === null) return;
    target.current = null;
    const el = content.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(key)}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.remove("dm-just-added");
    // 重新触发一次亮一下
    void el.offsetWidth;
    el.classList.add("dm-just-added");
  }, [asked]);
  const items = folded ? folded.items.slice(-limit) : [];
  const fresh = (key: string) => !initial.current?.has(key);
  return { attach, content, onScroll, atBottom, follow, items, fresh, stick, reveal };
}
