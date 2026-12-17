/**
 * 歌词组件逐字填色的时机计算（docs/adr-010-歌词插件.md §4、08-motion §1）：
 * 界面层用 Web Animations API 的 scaleX 线性推每个字的高亮遮罩，主线程不用每帧 rAF；
 * 这里算每个字在 nowMs 那一刻已经唱到多少、还有多久开始、需要播多久。
 */

export interface TimedWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface LyricsClock {
  positionMs: number;
  atMs: number;
  rate: number;
}

export interface WordFillPlan {
  /** 这一刻的初始进度 0～1 */
  from: number;
  /** 还要等多久开始填色（毫秒，>= 0） */
  delayMs: number;
  /** 从 from 推到 1 的时长（毫秒，>= 0） */
  durationMs: number;
  /** 是否需要起 WAAPI 动画（暂停、已经唱完、没有时长时不动） */
  animate: boolean;
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

/** 在 nowMs 那一刻唱到了第几毫秒 */
export function lyricsPositionAt(clock: LyricsClock, nowMs: number): number {
  return clock.positionMs + Math.max(0, nowMs - clock.atMs) * Math.max(0, clock.rate);
}

/** 算出单个字在 nowMs 时的填色动画计划 */
export function wordFillPlan(word: TimedWord, clock: LyricsClock, nowMs: number): WordFillPlan {
  const pos = lyricsPositionAt(clock, nowMs);
  const span = word.endMs - word.startMs;
  if (pos >= word.endMs) {
    return { from: 1, delayMs: 0, durationMs: 0, animate: false };
  }
  if (span <= 0) {
    const delayMs = clock.rate > 0 ? Math.max(0, (word.startMs - pos) / clock.rate) : 0;
    return { from: 0, delayMs, durationMs: 1, animate: clock.rate > 0 };
  }
  const from = pos <= word.startMs ? 0 : clamp01((pos - word.startMs) / span);
  if (clock.rate <= 0) {
    return { from, delayMs: 0, durationMs: 0, animate: false };
  }
  const delayMs = pos < word.startMs ? (word.startMs - pos) / clock.rate : 0;
  const remainingTrackMs = pos < word.startMs ? span : word.endMs - pos;
  return {
    from,
    delayMs,
    durationMs: Math.max(1, remainingTrackMs / clock.rate),
    animate: true,
  };
}

/**
 * 找出当前正在唱（或即将唱到）的字下标，用来只给正在唱与下一个字开 will-change-transform，
 * 避免整句常驻大量合成层（08-motion §1）。暂停、空词表或整句已唱完时返回 -1。
 */
export function activeWordIndex(words: readonly TimedWord[], clock: LyricsClock, nowMs: number): number {
  if (words.length === 0 || clock.rate <= 0) return -1;
  const pos = lyricsPositionAt(clock, nowMs);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w && pos < w.endMs) return i;
  }
  return -1;
}

/** 只给正在唱与下一个字开 will-change-transform */
export function shouldPromoteWord(index: number, activeIdx: number): boolean {
  return activeIdx >= 0 && (index === activeIdx || index === activeIdx + 1);
}

/**
 * 歌词组件是否应自动隐藏为完全透明（product.md 第 84 条）：
 * - 带播控的一体化播放器（controls: true）始终留着，方便随时点播/切歌；
 * - 纯透明歌词或无播控歌词：没有文字，或者当前未在播放（paused / rate <= 0）时隐藏为完全透明。
 */
export function shouldHideLyrics(
  view: { line: { text: string }; transparent?: boolean; controls?: boolean; rate: number },
  playing?: boolean,
): boolean {
  if (view.controls) return false;
  if (!view.line.text.trim()) return true;
  if (playing === false || view.rate <= 0) return true;
  return false;
}

export interface TimedLine {
  text: string;
  startMs: number;
  words?: readonly TimedWord[];
  /** 这一句时上一行 / 下一行显示什么（插件算好的：译文、跳过空行）；不写就取前后一句，空串是不显示 */
  prev?: string;
  next?: string;
}

/** 唱到第 index 句时上下两行显示什么：这一句自己写了就用它的（译文这类），没写取前后一句 */
export function neighbors(lines: readonly TimedLine[], index: number): { prev?: string; next?: string } {
  const cur = lines[index];
  const prev = cur?.prev ?? lines[index - 1]?.text;
  const next = cur?.next ?? lines[index + 1]?.text;
  return { ...(prev ? { prev } : {}), ...(next ? { next } : {}) };
}

/**
 * 整首歌词里 nowMs 那一刻唱到哪一句（插件接口 3.0：插件交整首，界面自己往下走）：
 * index 是当前句（还没到第一句是 -1）；untilNextMs 是离下一句开始还有多久（暂停、最后一句是 undefined）
 */
export function lineAt(
  lines: readonly TimedLine[],
  clock: LyricsClock,
  nowMs: number,
): { index: number; untilNextMs: number | undefined } {
  const pos = lyricsPositionAt(clock, nowMs);
  let index = -1;
  // 二分：最后一个 startMs <= pos 的
  let lo = 0;
  let hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lines[mid]?.startMs ?? 0) <= pos) {
      index = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  const next = lines[index + 1];
  const untilNextMs = next && clock.rate > 0 ? Math.max(0, (next.startMs - pos) / clock.rate) : undefined;
  return { index, untilNextMs };
}

/** 歌词组件里和进度有关的那几样（registry.ts 的 lyrics 样子是它的超集） */
interface LyricsTimeline extends LyricsClock {
  line: { text: string };
  lines?: readonly TimedLine[];
  prev?: string;
  next?: string;
  trackKey?: string;
}

/** 进度要用的那几样：哪首歌、在 atMs 那一刻播到哪、按什么速度走（暂停是 0） */
export type LiveClock = { trackKey: string; positionMs: number; atMs: number; rate: number } | null;

/**
 * 进度用哪一份：插件写了 trackKey 时，和正在播放对上就用正在播放的实时进度（暂停、拖进度插件不用再交）；
 * 对不上是已经换歌、插件还没交新的，先空着不显示错的歌词。没写 trackKey 的照旧用插件交的进度
 */
export function withLiveClock<V extends LyricsTimeline>(view: V, np: LiveClock): V {
  if (view.trackKey === undefined) return view;
  if (!np || np.trackKey !== view.trackKey) {
    const { lines: _lines, prev: _prev, next: _next, ...rest } = view;
    // 去掉的都是可选字段，line、rate 换成空的：形状仍是 V
    return { ...rest, line: { text: "" }, rate: 0 } as V;
  }
  return { ...view, positionMs: np.positionMs, atMs: np.atMs, rate: np.rate };
}
