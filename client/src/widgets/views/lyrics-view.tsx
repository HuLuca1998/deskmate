import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetView } from "../registry.ts";
import { progressAt } from "../system/media.ts";
import { mediaFeed } from "../system/media-feed.ts";
import { type LyricsClock, shouldHideLyrics, type TimedWord, wordFillPlan } from "./lyrics-timing.ts";
import { CoverArt } from "./media-view.tsx";

type Lyrics = Extract<WidgetView, { shape: "lyrics" }>;

const stop = (event: React.PointerEvent) => event.stopPropagation();

/** 订阅系统当前播放快照：拿封面、歌名歌手、播停态并转发切歌指令，不经插件桥传大图 */
function useMediaSnapshot() {
  const [state, setState] = useState(() => mediaFeed.get());
  useEffect(() => mediaFeed.subscribe(() => setState(mediaFeed.get())), []);
  return state;
}

/**
 * 单个字的逐字填色：底层淡字，上层高亮字做双向 translateX 对冲裁剪（纯 transform，08-motion §1），
 * 交给 Web Animations API 线性推，暂停或切到后台不空转 rAF。
 */
function KaraokeWord({ word, clock }: { word: TimedWord; clock: LyricsClock }) {
  const fillRef = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = fillRef.current;
    if (!el) return;
    const inner = el.firstElementChild as HTMLElement | null;
    const plan = wordFillPlan(word, clock, Date.now());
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

/** 底部极细进度条：WAAPI 线性推 scaleX，纯 transform 零 rAF */
function LyricsProgress({
  positionMs,
  durationMs,
  atMs,
  rate,
  playing,
}: {
  positionMs: number;
  durationMs: number;
  atMs: number;
  rate: number;
  playing: boolean;
}) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const p = progressAt(
      {
        shape: "media",
        title: "",
        artist: "",
        playing,
        positionMs,
        durationMs,
        atMs,
        rate,
        available: true,
      },
      Date.now(),
    );
    el.style.transform = `scaleX(${p})`;
    if (!playing || rate <= 0 || durationMs <= 0 || p >= 1) return;
    const remaining = (durationMs * (1 - p)) / rate;
    const anim = el.animate([{ transform: `scaleX(${p})` }, { transform: "scaleX(1)" }], {
      duration: remaining,
      easing: "linear",
      fill: "forwards",
    });
    return () => anim.cancel();
  }, [positionMs, durationMs, atMs, rate, playing]);
  if (durationMs <= 0) return null;
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2.5px] overflow-hidden bg-foreground/10"
    >
      <i ref={bar} className="block h-full origin-left bg-primary/85" />
    </span>
  );
}

/** Lyrimuse / Apple Music 风格专辑封面模糊氛围背景（无封面时铺柔和强调色光晕） */
function LyricsBackdrop({ artwork }: { artwork: string | undefined }) {
  return (
    <>
      {artwork ? (
        <img
          src={artwork}
          alt=""
          aria-hidden
          decoding="async"
          draggable={false}
          className="pointer-events-none absolute inset-0 size-full scale-150 object-cover opacity-55 blur-2xl saturate-150"
        />
      ) : (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 [background:radial-gradient(120%_100%_at_0%_0%,color-mix(in_srgb,var(--primary)_18%,transparent),transparent_72%)]"
        />
      )}
      <span aria-hidden className="pointer-events-none absolute inset-0 [background:var(--lyrics-scrim)]" />
    </>
  );
}

/** 迷你玻璃播控组（上一首 / 播停 / 下一首）；tight 用于 1 行高（44px）与 4×2 极限紧凑卡 */
function TransportControls({
  playing,
  disabled,
  size,
}: {
  playing: boolean;
  disabled: boolean;
  size: "tight" | "compact" | "regular";
}) {
  const { t } = useT();
  const playLabel = t(playing ? "widgets:media.pause" : "widgets:media.play");
  const btn = size === "tight" ? "size-5" : size === "compact" ? "size-6" : "size-7";
  const icon = size === "tight" ? "size-2.5" : size === "compact" ? "size-3" : "size-3.5";
  return (
    <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-secondary/75 p-0.5 shadow-[inset_0_0_0_1px_var(--border)]">
      <button
        type="button"
        className={cn(
          "grid place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none",
          btn,
        )}
        title={t("widgets:media.prev")}
        aria-label={t("widgets:media.prev")}
        disabled={disabled}
        onPointerDown={stop}
        onClick={() => mediaFeed.control("previous")}
      >
        <SkipBack className={icon} fill="currentColor" />
      </button>
      <button
        type="button"
        className={cn(
          "grid place-items-center rounded-full transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none",
          btn,
          playing && !disabled
            ? "bg-primary text-primary-foreground hover:bg-primary/90"
            : "bg-accent/80 text-foreground hover:bg-accent",
        )}
        title={playLabel}
        aria-label={playLabel}
        aria-pressed={playing}
        disabled={disabled}
        onPointerDown={stop}
        onClick={() => mediaFeed.control("toggle")}
      >
        {playing ? (
          <Pause className={icon} fill="currentColor" />
        ) : (
          <Play className={cn(icon, "translate-x-[0.5px]")} fill="currentColor" />
        )}
      </button>
      <button
        type="button"
        className={cn(
          "grid place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none",
          btn,
        )}
        title={t("widgets:media.next")}
        aria-label={t("widgets:media.next")}
        disabled={disabled}
        onPointerDown={stop}
        onClick={() => mediaFeed.control("next")}
      >
        <SkipForward className={icon} fill="currentColor" />
      </button>
    </span>
  );
}

/**
 * 歌词与播放+歌词一体化组件（docs/adr-010 §4、docs/rules/06-ui.md §3.1、product.md 第 73 条）：
 * - transparent: true → 纯透明无底无框悬浮歌词（适合灵动岛常驻行）
 * - controls: true → 封面 + 切歌控制 + 逐字歌词组合卡（5×2 / 6×2 两行、6×3 / 8×3 三行舞台）
 * - 默认 → 紧凑逐字歌词卡（4×1 / 5×1 单行胶囊、5×2 / 6×2 专辑封面模糊氛围两行卡）
 */
export function LyricsView({ view, size, emptyLabel }: { view: Lyrics; size: CellSize; emptyLabel?: string }) {
  const { t } = useT();
  const media = useMediaSnapshot();
  const np = media.nowPlaying;
  const lineRef = useRef<HTMLDivElement>(null);
  const words = view.line.words;
  const clock: LyricsClock = { positionMs: view.positionMs, atMs: view.atMs, rate: view.rate };
  const lineKey = view.line.text;
  const hidden = shouldHideLyrics(view, np ? np.playing : undefined);

  // 换句时轻微上浮淡入，只动 opacity 和 transform（08-motion §1）
  useLayoutEffect(() => {
    const el = lineRef.current;
    if (!el || !lineKey || hidden || reducedMotion()) return;
    const anim = el.animate(
      [
        { opacity: 0.35, transform: "translateY(4px)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: DUR[2], easing: EASE.outSoft },
    );
    return () => anim.cancel();
  }, [lineKey, hidden]);

  // 未播放或无字时自动完全透明隐藏（product.md 第 84 条）；仅编辑态/组件库预览显示淡虚线占位便于拖放调整
  if (hidden) {
    if (!emptyLabel) return null;
    return (
      <div className="flex h-full min-w-0 items-center justify-center px-2">
        <span className="truncate rounded-full border border-dashed border-foreground/22 bg-background/25 px-3 py-1 text-[11px] font-medium text-muted-foreground">
          {emptyLabel}
        </span>
      </div>
    );
  }

  const activeLine =
    words && words.length > 0
      ? words.map((w) => <KaraokeWord key={`${w.startMs}-${w.endMs}-${w.text}`} word={w} clock={clock} />)
      : view.line.text;

  // 1) 纯透明无底无框歌词：零卡片背景、零描边；1 行高（44px）即可清爽排下两行歌词
  if (view.transparent) {
    const compact = size.h < 2;
    return (
      <div
        ref={lineRef}
        className={cn(
          "flex h-full min-w-0 flex-col items-center justify-center px-1.5 text-center [text-shadow:var(--lyrics-shadow)]",
          compact ? "gap-0" : "gap-0.5",
        )}
        title={view.line.text}
      >
        <b
          className={cn(
            "w-full truncate font-semibold",
            compact ? "text-[13.5px] leading-[1.22]" : "text-[17px] leading-snug",
          )}
        >
          {activeLine}
        </b>
        {view.next ? (
          <small
            className={cn(
              "w-full truncate font-medium text-foreground/72",
              compact ? "text-[10.5px] leading-[1.2]" : "text-[12px] leading-tight",
            )}
          >
            {view.next}
          </small>
        ) : null}
      </div>
    );
  }

  const progressBar = np ? (
    <LyricsProgress
      positionMs={np.positionMs}
      durationMs={np.durationMs ?? 0}
      atMs={np.atMs}
      rate={np.rate}
      playing={np.playing}
    />
  ) : null;

  // 2) 1 行高（44px）极致紧凑胶囊：
  //    - 2×1（96×44）带 controls：迷你圆形封面 + 圆形播停钮（仿控制中心迷你胶囊）
  //    - 3×1（148×44）：不放封面留足歌词宽度；带 controls 时右侧放单枚播停圆钮
  //    - 4×1 / 5×1：迷你圆形封面 + 两行逐字歌词；带 controls 时 4×1 放单枚播停，5×1 及以上放完整三键切歌胶囊
  if (size.h < 2) {
    const playLabel = t(np?.playing ? "widgets:media.pause" : "widgets:media.play");
    if (size.w <= 2 && view.controls) {
      return (
        <div
          className="relative flex h-full items-center justify-center gap-3 overflow-hidden px-2"
          title={np?.title ? `${np.title}${np.artist ? ` · ${np.artist}` : ""}` : view.line.text}
        >
          <LyricsBackdrop artwork={np?.artwork} />
          <CoverArt src={np?.artwork} className="relative z-10 size-7 rounded-full" />
          <button
            type="button"
            className={cn(
              "relative z-10 grid size-7 shrink-0 place-items-center rounded-full transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:opacity-35",
              np?.playing && media.available
                ? "bg-primary text-primary-foreground hover:bg-primary/90"
                : "bg-secondary/80 text-foreground hover:bg-accent",
            )}
            title={playLabel}
            aria-label={playLabel}
            aria-pressed={np?.playing ?? false}
            disabled={!media.available}
            onPointerDown={stop}
            onClick={() => mediaFeed.control("toggle")}
          >
            {np?.playing ? (
              <Pause className="size-3" fill="currentColor" />
            ) : (
              <Play className="size-3 translate-x-[0.5px]" fill="currentColor" />
            )}
          </button>
          {progressBar}
        </div>
      );
    }
    const sub = view.next || (view.controls && np ? (np.artist ? `${np.title} · ${np.artist}` : np.title) : "");
    const showArt = size.w >= 4;
    return (
      <div
        className={cn(
          "relative flex h-full items-center gap-1.5 overflow-hidden",
          showArt ? "px-1.5" : view.controls ? "px-2" : "justify-center px-2.5 text-center",
        )}
        title={view.next ? `${view.line.text}\n${view.next}` : view.line.text}
      >
        <LyricsBackdrop artwork={np?.artwork} />
        {showArt ? <CoverArt src={np?.artwork} className="relative z-10 size-6 rounded-full" /> : null}
        <div ref={lineRef} className="relative z-10 flex min-w-0 flex-1 flex-col justify-center">
          <b
            className={cn(
              "block truncate font-semibold",
              sub ? "text-[12.5px] leading-[1.2]" : "text-[13.5px] leading-tight",
            )}
          >
            {activeLine}
          </b>
          {sub ? <small className="block truncate text-[9.5px] leading-[1.18] text-foreground/70">{sub}</small> : null}
        </div>
        {view.controls ? (
          size.w >= 5 ? (
            <div className="relative z-10">
              <TransportControls playing={np?.playing ?? false} disabled={!media.available} size="tight" />
            </div>
          ) : (
            <button
              type="button"
              className={cn(
                "relative z-10 grid size-6 shrink-0 place-items-center rounded-full transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:opacity-35",
                np?.playing && media.available
                  ? "bg-primary text-primary-foreground hover:bg-primary/90"
                  : "bg-secondary/80 text-foreground hover:bg-accent",
              )}
              title={playLabel}
              aria-label={playLabel}
              aria-pressed={np?.playing ?? false}
              disabled={!media.available}
              onPointerDown={stop}
              onClick={() => mediaFeed.control("toggle")}
            >
              {np?.playing ? (
                <Pause className="size-2.5" fill="currentColor" />
              ) : (
                <Play className="size-2.5 translate-x-[0.5px]" fill="currentColor" />
              )}
            </button>
          )
        ) : null}
        {progressBar}
      </div>
    );
  }

  // 3) 播放 + 歌词一体化卡片（4×2 / 5×2 顶栏播控 + 满宽两行歌词，5×3 三行舞台）
  if (view.controls) {
    const trackTitle = np?.title || t("widgets:media.idle");
    const trackArtist = np?.artist || "";
    if (size.h >= 3) {
      return (
        <div className="relative flex h-full flex-col justify-between overflow-hidden p-2" title={view.line.text}>
          <LyricsBackdrop artwork={np?.artwork} />
          <div className="relative z-10 flex items-center gap-2">
            <CoverArt src={np?.artwork} className="size-8 rounded-[9px]" />
            <div className="min-w-0 flex-1 leading-tight">
              <b className="block truncate text-[12px] font-semibold text-foreground">{trackTitle}</b>
              {trackArtist ? (
                <small className="block truncate text-[10px] text-foreground/65">{trackArtist}</small>
              ) : null}
            </div>
            <TransportControls playing={np?.playing ?? false} disabled={!media.available} size="compact" />
          </div>
          <div ref={lineRef} className="relative z-10 my-auto flex min-w-0 flex-col gap-0.5 px-0.5 pt-1">
            {view.prev ? <small className="truncate text-[10.5px] text-foreground/42">{view.prev}</small> : null}
            <b className="truncate text-[15.5px] leading-snug font-semibold">{activeLine}</b>
            {view.next ? <small className="truncate text-[11px] text-foreground/72">{view.next}</small> : null}
          </div>
          {progressBar}
        </div>
      );
    }
    // 4×2 / 5×2 极致紧凑两行一体化：顶栏小封面 + 歌名 + 三键切歌，下方整行满宽两行逐字歌词，不浪费一点宽度
    return (
      <div className="relative flex h-full flex-col justify-between overflow-hidden p-2" title={view.line.text}>
        <LyricsBackdrop artwork={np?.artwork} />
        <div className="relative z-10 flex items-center gap-1.5">
          <CoverArt src={np?.artwork} className="size-7 rounded-[8px]" />
          <div className="min-w-0 flex-1 leading-tight">
            <b className="block truncate text-[11px] font-semibold text-foreground">{trackTitle}</b>
            {trackArtist ? (
              <small className="block truncate text-[9.5px] text-foreground/65">{trackArtist}</small>
            ) : null}
          </div>
          <TransportControls playing={np?.playing ?? false} disabled={!media.available} size="tight" />
        </div>
        <div ref={lineRef} className="relative z-10 flex min-w-0 flex-col px-0.5">
          <b className="truncate text-[14px] leading-[1.25] font-semibold">{activeLine}</b>
          {view.next ? (
            <small className="truncate text-[10.5px] leading-[1.2] text-foreground/70">{view.next}</small>
          ) : null}
        </div>
        {progressBar}
      </div>
    );
  }

  // 4) 紧凑两行歌词卡片（5×2 / 6×2）：专辑封面动态模糊底 + 居中大字逐字歌词 + 次行 + 底部极细进度条
  return (
    <div
      className="relative flex h-full min-w-0 flex-col items-center justify-center overflow-hidden px-3.5 py-2.5 text-center"
      title={view.line.text}
    >
      <LyricsBackdrop artwork={np?.artwork} />
      <div ref={lineRef} className="relative z-10 flex w-full min-w-0 flex-col items-center gap-0.5">
        {view.prev && size.h >= 3 ? (
          <small className="w-full truncate text-[11.5px] text-foreground/42">{view.prev}</small>
        ) : null}
        <b className="w-full truncate text-[17.5px] leading-snug font-semibold">{activeLine}</b>
        {view.next ? <small className="w-full truncate text-[12px] text-foreground/72">{view.next}</small> : null}
      </div>
      {progressBar}
    </div>
  );
}
