import { useLayoutEffect, useRef } from "react";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetView } from "../registry.ts";
import { type LyricsClock, type TimedWord, wordFillPlan } from "./lyrics-timing.ts";

type Lyrics = Extract<WidgetView, { shape: "lyrics" }>;

/**
 * 单个字的逐字填色：底层淡字，上层高亮字套一个 scaleX 遮罩（纯 transform，08-motion §1），
 * 交给 Web Animations API 线性推，暂停或切到后台不空转 rAF。
 */
function KaraokeWord({ word, clock }: { word: TimedWord; clock: LyricsClock }) {
  const fillRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = fillRef.current;
    if (!el) return;
    const inner = el.firstElementChild as HTMLElement | null;
    const plan = wordFillPlan(word, clock, Date.now());
    // 双向 translateX 对冲：外层 overflow-hidden 往左移、内层等距往右移，文字位置不动，
    // 右侧裁剪边从左向右扫过，全程纯 transform 合成层（08-motion §1），不触发布局、不空转 rAF
    const fromX = (plan.from - 1) * 100;
    el.style.transform = `translateX(${fromX}%)`;
    if (inner) inner.style.transform = `translateX(${-fromX}%)`;
    if (!plan.animate || reducedMotion()) return;
    const outerAnim = el.animate([{ transform: `translateX(${fromX}%)` }, { transform: "translateX(0%)" }], {
      delay: plan.delayMs,
      duration: plan.durationMs,
      easing: "linear",
      fill: "forwards",
    });
    const innerAnim = inner?.animate([{ transform: `translateX(${-fromX}%)` }, { transform: "translateX(0%)" }], {
      delay: plan.delayMs,
      duration: plan.durationMs,
      easing: "linear",
      fill: "forwards",
    });
    return () => {
      outerAnim.cancel();
      innerAnim?.cancel();
    };
  }, [word, clock]);

  return (
    <span className="relative inline-block align-baseline whitespace-pre">
      <span className="text-foreground/38">{word.text}</span>
      <span
        ref={fillRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden will-change-transform"
      >
        <span className="inline-block text-foreground will-change-transform">{word.text}</span>
      </span>
    </span>
  );
}

/**
 * 歌词组件（docs/adr-010-歌词插件.md §4）：首页和灵动岛共用。
 * 有逐字时间轴时做逐字填色（纯 transform WAAPI，0 rAF）；换句时淡入略微上移（--dur-2，--ease-out-soft）；
 * 只有一行高的格子放不下第二行，只画当前这句。
 */
export function LyricsView({ view, size }: { view: Lyrics; size: CellSize }) {
  const lineRef = useRef<HTMLDivElement>(null);
  const words = view.line.words;
  const clock: LyricsClock = { positionMs: view.positionMs, atMs: view.atMs, rate: view.rate };
  const lineKey = view.line.text;

  // 换句时轻微上浮淡入，只动 opacity 和 transform（08-motion §1）
  useLayoutEffect(() => {
    const el = lineRef.current;
    if (!el || !lineKey || reducedMotion()) return;
    const anim = el.animate(
      [
        { opacity: 0.35, transform: "translateY(4px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: DUR[2], easing: EASE.outSoft },
    );
    return () => anim.cancel();
  }, [lineKey]);

  return (
    <div ref={lineRef} className="flex h-full min-w-0 flex-col justify-center gap-0.5" title={view.line.text}>
      <b className="truncate text-[15px] leading-snug font-semibold">
        {words && words.length > 0
          ? words.map((w) => <KaraokeWord key={`${w.startMs}-${w.endMs}-${w.text}`} word={w} clock={clock} />)
          : view.line.text}
      </b>
      {view.next && size.h > 1 ? <small className="truncate text-xs text-muted-foreground">{view.next}</small> : null}
    </div>
  );
}
