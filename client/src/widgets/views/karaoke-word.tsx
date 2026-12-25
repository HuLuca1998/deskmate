import { memo, useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { type LyricsClock, type TimedWord, wordFillPlan } from "./lyrics-timing.ts";

interface KaraokeWordProps {
  index: number;
  word: TimedWord;
  clock: LyricsClock;
  /** 仅正在唱和下一个字为 true，控制 will-change-transform 合成层窗口 */
  promote: boolean;
  onWordEnd(index: number): void;
}

/**
 * 单个字的逐字填色：底层淡字，上层高亮字做双向 translateX 对冲裁剪（纯 transform，08-motion §1），
 * 交给 Web Animations API 线性推，暂停或切到后台不空转 rAF。
 * 包在 memo 里并配合稳定 clock，避免同句重画时反复取消重建所有字的 WAAPI 动画。
 */
export const KaraokeWord = memo(function KaraokeWord({ index, word, clock, promote, onWordEnd }: KaraokeWordProps) {
  const fillRef = useRef<HTMLSpanElement>(null);
  const onEndRef = useRef(onWordEnd);
  onEndRef.current = onWordEnd;

  useLayoutEffect(() => {
    const el = fillRef.current;
    if (!el) return;
    const inner = el.firstElementChild as HTMLElement | null;
    const plan = wordFillPlan(word, clock, Date.now());
    const fromX = (plan.from - 1) * 100;
    el.style.transform = `translateX(${fromX}%)`;
    if (inner) inner.style.transform = `translateX(${-fromX}%)`;
    if (!plan.animate) return;
    if (reducedMotion()) {
      // 「减少动态效果」：不做逐字扫过，到这个字该唱的时候整字一下亮起来。
      // 以前这里直接不动：整句一直是没唱到的那种淡字，也不报「这个字唱完了」
      const show = setTimeout(() => {
        el.style.transform = "translateX(0%)";
        if (inner) inner.style.transform = "translateX(0%)";
      }, plan.delayMs);
      const end = setTimeout(() => onEndRef.current(index), plan.delayMs + plan.durationMs);
      return () => {
        clearTimeout(show);
        clearTimeout(end);
      };
    }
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
    outerAnim.onfinish = () => onEndRef.current(index);
    return () => {
      outerAnim.onfinish = null;
      outerAnim.cancel();
      innerAnim?.cancel();
    };
  }, [index, word, clock]);

  return (
    <span className="relative inline-block align-baseline whitespace-pre">
      <span className="text-foreground/38">{word.text}</span>
      <span
        ref={fillRef}
        aria-hidden
        className={cn("pointer-events-none absolute inset-0 overflow-hidden", promote && "will-change-transform")}
      >
        <span className={cn("inline-block text-foreground", promote && "will-change-transform")}>{word.text}</span>
      </span>
    </span>
  );
});
