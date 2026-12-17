import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetView } from "../registry.ts";
import { mediaFeed } from "../system/media-feed.ts";
import { KaraokeWord } from "./karaoke-word.tsx";
import {
  activeWordIndex,
  type LyricsClock,
  lineAt,
  shouldHideLyrics,
  shouldPromoteWord,
  withLiveClock,
} from "./lyrics-timing.ts";
import { CoverArt, MediaProgress, PlayToggleButton, TransportControls } from "./media-controls.tsx";

type Lyrics = Extract<WidgetView, { shape: "lyrics" }>;

/** 订阅系统当前播放快照：拿封面、歌名歌手、播停态并转发切歌指令，不经插件桥传大图 */
function useMediaSnapshot() {
  const [state, setState] = useState(() => mediaFeed.get());
  useEffect(() => mediaFeed.subscribe(() => setState(mediaFeed.get())), []);
  return state;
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

/**
 * 插件交了整首（lines）：按进度挑当前句、上一句、下一句，到下一句开始时再挑一次（只排一个定时器，不每帧算）。
 * 没交整首的照旧用插件交的那一句
 */
function useTimeline(view: Lyrics): Lyrics {
  const lines = view.lines;
  const [index, setIndex] = useState(() => (lines ? lineAt(lines, view, Date.now()).index : -1));
  useEffect(() => {
    if (!lines) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pick = () => {
      const at = lineAt(lines, view, Date.now());
      setIndex(at.index);
      // 多等 1 毫秒，免得算出来还差一点没到
      if (at.untilNextMs !== undefined) timer = setTimeout(pick, at.untilNextMs + 1);
    };
    pick();
    return () => clearTimeout(timer);
  }, [lines, view]);
  return useMemo(() => {
    if (!lines) return view;
    const cur = lines[index];
    const prev = lines[index - 1]?.text;
    const next = lines[index + 1]?.text;
    const { prev: _prev, next: _next, ...rest } = view;
    return {
      ...rest,
      line: cur ? { text: cur.text, ...(cur.words ? { words: cur.words } : {}) } : { text: "" },
      ...(prev ? { prev } : {}),
      ...(next ? { next } : {}),
    };
  }, [lines, index, view]);
}

/**
 * 歌词与播放+歌词一体化组件（docs/adr-010 §4、docs/rules/06-ui.md §3.1、product.md 第 73 条）：
 * - transparent: true → 纯透明无底无框悬浮歌词（适合灵动岛常驻行）
 * - controls: true → 封面 + 切歌控制 + 逐字歌词组合卡（5×2 / 6×2 两行、6×3 / 8×3 三行舞台）
 * - 默认 → 紧凑逐字歌词卡（4×1 / 5×1 单行胶囊、5×2 / 6×2 专辑封面模糊氛围两行卡）
 */
export function LyricsView({ view: given, size, emptyLabel }: { view: Lyrics; size: CellSize; emptyLabel?: string }) {
  const { t } = useT();
  const media = useMediaSnapshot();
  const np = media.nowPlaying;
  // 只在影响进度的字段变了时重算，正在播放别的字段（封面）变了不重排定时器
  const trackKey = np?.trackKey;
  const positionMs = np?.positionMs ?? 0;
  const atMs = np?.atMs ?? 0;
  const rate = np?.playing ? np.rate : 0;
  const live = useMemo(
    () => withLiveClock(given, trackKey === undefined ? null : { trackKey, positionMs, atMs, rate }),
    [given, trackKey, positionMs, atMs, rate],
  );
  const view = useTimeline(live);
  const lineRef = useRef<HTMLDivElement>(null);
  const words = view.line.words;
  const clock = useMemo<LyricsClock>(
    () => ({ positionMs: view.positionMs, atMs: view.atMs, rate: view.rate }),
    [view.positionMs, view.atMs, view.rate],
  );
  const lineKey = view.line.text;
  const hidden = shouldHideLyrics(view, np ? np.playing : undefined);
  const [activeIdx, setActiveIdx] = useState(() => (words ? activeWordIndex(words, clock, Date.now()) : -1));
  const wordCount = words?.length ?? 0;

  useEffect(() => {
    setActiveIdx(words ? activeWordIndex(words, clock, Date.now()) : -1);
  }, [words, clock]);

  const onWordEnd = useCallback(
    (index: number) => {
      setActiveIdx((cur) => (cur <= index ? (index + 1 < wordCount ? index + 1 : -1) : cur));
    },
    [wordCount],
  );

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
        <span className="truncate rounded-full border border-dashed border-foreground/22 bg-background/25 px-3 py-1 text-caption font-medium text-muted-foreground">
          {emptyLabel}
        </span>
      </div>
    );
  }

  const activeLine =
    words && words.length > 0
      ? words.map((w, i) => (
          <KaraokeWord
            key={`${w.startMs}-${w.endMs}-${w.text}`}
            index={i}
            word={w}
            clock={clock}
            promote={shouldPromoteWord(i, activeIdx)}
            onWordEnd={onWordEnd}
          />
        ))
      : view.line.text;

  // 1) 纯透明无底无框歌词：零卡片背景、零描边；1 行高（44px）即可清爽排下两行歌词
  if (view.transparent) {
    const compact = size.h < 2;
    return (
      <Tip label={view.line.text}>
        <div
          ref={lineRef}
          className={cn(
            "flex h-full min-w-0 flex-col items-center justify-center px-1.5 text-center [text-shadow:var(--lyrics-shadow)]",
            compact ? "gap-0" : "gap-0.5",
          )}
        >
          <b
            className={cn(
              "w-full truncate font-semibold",
              compact ? "text-body leading-[1.22]" : "text-display leading-snug",
            )}
          >
            {activeLine}
          </b>
          {view.next ? (
            <small
              className={cn(
                "w-full truncate font-medium text-foreground/72",
                compact ? "text-2xs leading-[1.2]" : "text-xs leading-tight",
              )}
            >
              {view.next}
            </small>
          ) : null}
        </div>
      </Tip>
    );
  }

  const progressBar = np ? (
    <MediaProgress
      positionMs={np.positionMs}
      durationMs={np.durationMs ?? 0}
      atMs={np.atMs}
      rate={np.rate}
      playing={np.playing}
      hideWhenUnknown
      trackClassName="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-[2.5px] overflow-hidden bg-foreground/10"
      barClassName="bg-primary/85"
    />
  ) : null;

  const transportProps = {
    playing: np?.playing ?? false,
    disabled: !media.available,
    onPrev: () => mediaFeed.control("previous"),
    onToggle: () => mediaFeed.control("toggle"),
    onNext: () => mediaFeed.control("next"),
  };

  // 2) 1 行高（44px）极致紧凑胶囊
  if (size.h < 2) {
    if (size.w <= 2 && view.controls) {
      const trackTip = np?.title ? `${np.title}${np.artist ? ` · ${np.artist}` : ""}` : view.line.text;
      return (
        <div className="relative flex h-full items-center justify-center gap-3 overflow-hidden px-2">
          <LyricsBackdrop artwork={np?.artwork} />
          <Tip label={trackTip}>
            <span className="relative z-10 inline-flex">
              <CoverArt src={np?.artwork} className="size-7 rounded-full" />
            </span>
          </Tip>
          <PlayToggleButton
            playing={transportProps.playing}
            disabled={transportProps.disabled}
            sizeClass="size-7"
            iconClass="size-3"
            className="relative z-10"
            onToggle={transportProps.onToggle}
          />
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
      >
        <LyricsBackdrop artwork={np?.artwork} />
        {showArt ? <CoverArt src={np?.artwork} className="relative z-10 size-6 rounded-full" /> : null}
        <Tip label={view.next ? `${view.line.text} · ${view.next}` : view.line.text}>
          <div ref={lineRef} className="relative z-10 flex min-w-0 flex-1 flex-col justify-center">
            <b className={cn("block truncate text-body font-semibold", sub ? "leading-[1.2]" : "leading-tight")}>
              {activeLine}
            </b>
            {sub ? <small className="block truncate text-2xs leading-[1.18] text-foreground/70">{sub}</small> : null}
          </div>
        </Tip>
        {view.controls ? (
          size.w >= 5 ? (
            <div className="relative z-10">
              <TransportControls {...transportProps} size="tight" />
            </div>
          ) : (
            <PlayToggleButton
              playing={transportProps.playing}
              disabled={transportProps.disabled}
              sizeClass="size-6"
              iconClass="size-2.5"
              className="relative z-10"
              onToggle={transportProps.onToggle}
            />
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
        <div className="relative flex h-full flex-col justify-between overflow-hidden p-2">
          <LyricsBackdrop artwork={np?.artwork} />
          <div className="relative z-10 flex items-center gap-2">
            <CoverArt src={np?.artwork} className="size-8 rounded-[9px]" />
            <div className="min-w-0 flex-1 leading-tight">
              <b className="block truncate text-xs font-semibold text-foreground">{trackTitle}</b>
              {trackArtist ? <small className="block truncate text-2xs text-foreground/65">{trackArtist}</small> : null}
            </div>
            <TransportControls {...transportProps} size="compact" />
          </div>
          <Tip label={view.line.text}>
            <div ref={lineRef} className="relative z-10 my-auto flex min-w-0 flex-col gap-0.5 px-0.5 pt-1">
              {view.prev ? <small className="truncate text-2xs text-foreground/42">{view.prev}</small> : null}
              <b className="truncate text-title leading-snug font-semibold">{activeLine}</b>
              {view.next ? <small className="truncate text-caption text-foreground/72">{view.next}</small> : null}
            </div>
          </Tip>
          {progressBar}
        </div>
      );
    }
    return (
      <div className="relative flex h-full flex-col justify-between overflow-hidden p-2">
        <LyricsBackdrop artwork={np?.artwork} />
        <div className="relative z-10 flex items-center gap-1.5">
          <CoverArt src={np?.artwork} className="size-7 rounded-[8px]" />
          <div className="min-w-0 flex-1 leading-tight">
            <b className="block truncate text-caption font-semibold text-foreground">{trackTitle}</b>
            {trackArtist ? <small className="block truncate text-2xs text-foreground/65">{trackArtist}</small> : null}
          </div>
          <TransportControls {...transportProps} size="tight" />
        </div>
        <Tip label={view.line.text}>
          <div ref={lineRef} className="relative z-10 flex min-w-0 flex-col px-0.5">
            <b className="truncate text-title leading-[1.25] font-semibold">{activeLine}</b>
            {view.next ? (
              <small className="truncate text-2xs leading-[1.2] text-foreground/70">{view.next}</small>
            ) : null}
          </div>
        </Tip>
        {progressBar}
      </div>
    );
  }

  // 4) 紧凑两行歌词卡片（5×2 / 6×2）：专辑封面动态模糊底 + 居中大字逐字歌词 + 次行 + 底部极细进度条
  return (
    <Tip label={view.line.text}>
      <div className="relative flex h-full min-w-0 flex-col items-center justify-center overflow-hidden px-3.5 py-2.5 text-center">
        <LyricsBackdrop artwork={np?.artwork} />
        <div ref={lineRef} className="relative z-10 flex w-full min-w-0 flex-col items-center gap-0.5">
          {view.prev && size.h >= 3 ? (
            <small className="w-full truncate text-caption text-foreground/42">{view.prev}</small>
          ) : null}
          <b className="w-full truncate text-display leading-snug font-semibold">{activeLine}</b>
          {view.next ? <small className="w-full truncate text-xs text-foreground/72">{view.next}</small> : null}
        </div>
        {progressBar}
      </div>
    </Tip>
  );
}
