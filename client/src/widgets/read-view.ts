import type { IconName, WidgetView } from "./registry.ts";

/**
 * 插件交来的「现在该显示什么」（plugins.widgetView、listWidgetViews）：画之前按样式的种类逐项查（硬规矩 4）。
 * server 只查了外形（是对象、有 shape、不太大），种类归界面层，所以在这里查。
 * 不认识的种类、缺字段、类型不对、数不在范围里的，整个不收（回 undefined），由调用方画成空的占位。
 * 「page」只有界面层自己给（插件的页面组件），插件交来的不收：不然插件能让别的组件格去加载任意地址。
 */

/** 能挑的图标：和 IconName 一一对上（下面的类型检查守着，加了图标忘了加这里编不过） */
const ICON_NAMES = [
  "moon",
  "wifi",
  "bluetooth",
  "volume",
  "sun",
  "battery",
  "folder",
  "globe",
  "terminal",
  "settings",
  "music",
] as const satisfies readonly IconName[];
type MissingIcon = Exclude<IconName, (typeof ICON_NAMES)[number]>;
const ICONS_COMPLETE: MissingIcon extends never ? true : false = true;
void ICONS_COMPLETE;

/** 一段给人看的字最长多少：组件格里放不下更长的，再长多半是坏数据 */
const MAX_TEXT = 200;
/** 一句歌词、逐字时间的上限 */
const MAX_LINE = 500;
const MAX_WORDS = 200;
/** 整首歌词最多几句 */
const MAX_LINES = 400;
const MAX_LAUNCHER = 16;
const MAX_METRICS_ITEMS = 4;
const MAX_SPARK = 24;
const METRIC_TONES = ["accent", "ok", "warn", "danger", "muted"] as const;
type MetricTone = (typeof METRIC_TONES)[number];

type R = Record<string, unknown>;

function record(value: unknown): R | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as R) : undefined;
}

const text = (v: unknown, max = MAX_TEXT): v is string => typeof v === "string" && v.length <= max;
const optText = (v: unknown, max = MAX_TEXT): boolean => v === undefined || text(v, max);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const unit = (v: unknown): v is number => finite(v) && v >= 0 && v <= 1;
const icon = (v: unknown): v is IconName => ICON_NAMES.some((name) => name === v);

type TimedWord = { text: string; startMs: number; endMs: number };

/** 一句的逐字时间；没写是 []，坏了回 undefined */
function readWords(raw: unknown): TimedWord[] | undefined {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_WORDS) return undefined;
  const words: TimedWord[] = [];
  for (const item of raw) {
    const w = record(item);
    if (!w || !text(w.text, MAX_LINE) || !finite(w.startMs) || !finite(w.endMs) || w.endMs < w.startMs)
      return undefined;
    words.push({ text: w.text, startMs: w.startMs, endMs: w.endMs });
  }
  return words;
}

/** 整首带时间的歌词：按开始时间排好、不倒退；坏一句整份不收 */
function readLines(raw: unknown) {
  if (!Array.isArray(raw) || raw.length > MAX_LINES) return undefined;
  const lines: { text: string; startMs: number; words?: TimedWord[]; prev?: string; next?: string }[] = [];
  for (const item of raw) {
    const l = record(item);
    const words = l ? readWords(l.words) : undefined;
    if (!l || !words || !text(l.text, MAX_LINE) || !finite(l.startMs) || l.startMs < 0) return undefined;
    // 上下行（译文这类），空串是「不显示」
    if (!optText(l.prev, MAX_LINE) || !optText(l.next, MAX_LINE)) return undefined;
    if (lines.length > 0 && l.startMs < (lines.at(-1)?.startMs ?? 0)) return undefined;
    lines.push({
      text: l.text,
      startMs: l.startMs,
      ...(l.words !== undefined ? { words } : {}),
      ...(typeof l.prev === "string" ? { prev: l.prev } : {}),
      ...(typeof l.next === "string" ? { next: l.next } : {}),
    });
  }
  return lines;
}

function readLyrics(r: R): WidgetView | undefined {
  const line = record(r.line);
  if (!line || !text(line.text, MAX_LINE) || !optText(r.prev, MAX_LINE) || !optText(r.next, MAX_LINE)) return undefined;
  if (r.transparent !== undefined && typeof r.transparent !== "boolean") return undefined;
  if (r.controls !== undefined && typeof r.controls !== "boolean") return undefined;
  if (!finite(r.positionMs) || r.positionMs < 0 || !finite(r.atMs) || !finite(r.rate) || r.rate < 0) return undefined;
  const words = readWords(line.words);
  if (!words) return undefined;
  const lines = r.lines === undefined ? undefined : readLines(r.lines);
  if (r.lines !== undefined && !lines) return undefined;
  if (!optText(r.trackKey, MAX_LINE)) return undefined;
  return {
    shape: "lyrics",
    line: { text: line.text, ...(line.words !== undefined ? { words } : {}) },
    ...(typeof r.prev === "string" ? { prev: r.prev } : {}),
    ...(typeof r.next === "string" ? { next: r.next } : {}),
    ...(lines ? { lines } : {}),
    ...(typeof r.trackKey === "string" ? { trackKey: r.trackKey } : {}),
    ...(r.transparent === true ? { transparent: true } : {}),
    ...(r.controls === true ? { controls: true } : {}),
    positionMs: r.positionMs,
    atMs: r.atMs,
    rate: r.rate,
  };
}

/** 封面只收图片的 data URL：不让插件借封面去连别的地址 */
const artwork = (v: unknown): v is string => typeof v === "string" && v.startsWith("data:image/");

function readMedia(r: R): WidgetView | undefined {
  if (!text(r.title) || !text(r.artist) || typeof r.playing !== "boolean" || typeof r.available !== "boolean")
    return undefined;
  const { positionMs, durationMs, atMs, rate } = r;
  if (!finite(positionMs) || positionMs < 0 || !finite(durationMs) || durationMs < 0) return undefined;
  if (!finite(atMs) || !finite(rate) || rate < 0) return undefined;
  if (r.artwork !== undefined && !artwork(r.artwork)) return undefined;
  return {
    shape: "media",
    title: r.title,
    artist: r.artist,
    playing: r.playing,
    positionMs,
    durationMs,
    atMs,
    rate,
    ...(artwork(r.artwork) ? { artwork: r.artwork } : {}),
    available: r.available,
  };
}

function readMetrics(r: R): WidgetView | undefined {
  if (!text(r.title, 40) || !optText(r.subtitle, 80)) return undefined;
  if (!Array.isArray(r.items) || r.items.length === 0 || r.items.length > MAX_METRICS_ITEMS) return undefined;
  const items: Array<{
    label: string;
    value: string;
    sub?: string;
    ratio?: number;
    tone?: MetricTone;
    spark?: number[];
  }> = [];
  for (const raw of r.items) {
    const it = record(raw);
    if (!it || !text(it.label, 24) || !text(it.value, 32) || !optText(it.sub, 40)) return undefined;
    if (it.ratio !== undefined && !unit(it.ratio)) return undefined;
    let tone: MetricTone | undefined;
    if (it.tone !== undefined) {
      tone = METRIC_TONES.find((t) => t === it.tone);
      if (!tone) return undefined;
    }
    let spark: number[] | undefined;
    if (it.spark !== undefined) {
      if (!Array.isArray(it.spark) || it.spark.length > MAX_SPARK) return undefined;
      spark = [];
      for (const n of it.spark) {
        if (!unit(n)) return undefined;
        spark.push(n);
      }
    }
    items.push({
      label: it.label,
      value: it.value,
      ...(typeof it.sub === "string" ? { sub: it.sub } : {}),
      ...(typeof it.ratio === "number" ? { ratio: it.ratio } : {}),
      ...(tone ? { tone } : {}),
      ...(spark ? { spark } : {}),
    });
  }
  return {
    shape: "metrics",
    title: r.title,
    ...(typeof r.subtitle === "string" ? { subtitle: r.subtitle } : {}),
    items,
  };
}

function readLauncher(r: R): WidgetView | undefined {
  if (!Array.isArray(r.items) || r.items.length > MAX_LAUNCHER) return undefined;
  const items: { id: string; icon: IconName; label: string }[] = [];
  for (const raw of r.items) {
    const it = record(raw);
    if (!it || !text(it.id, 64) || !icon(it.icon) || !text(it.label)) return undefined;
    if (items.some((x) => x.id === it.id)) return undefined;
    items.push({ id: it.id, icon: it.icon, label: it.label });
  }
  return { shape: "launcher", items };
}

/** 插件交来的一份样子：按种类查过的交出去，只留认识的字段；不认识或坏的回 undefined */
export function readWidgetView(raw: unknown): WidgetView | undefined {
  const r = record(raw);
  if (!r) return undefined;
  switch (r.shape) {
    case "heading":
      return text(r.title) && optText(r.note)
        ? { shape: "heading", title: r.title, ...(typeof r.note === "string" ? { note: r.note } : {}) }
        : undefined;
    case "figure":
      return text(r.value, 40) && optText(r.caption)
        ? { shape: "figure", value: r.value, ...(typeof r.caption === "string" ? { caption: r.caption } : {}) }
        : undefined;
    case "media":
      return readMedia(r);
    case "toggle":
      return icon(r.icon) && text(r.label) && text(r.note) && typeof r.on === "boolean"
        ? { shape: "toggle", icon: r.icon, label: r.label, note: r.note, on: r.on }
        : undefined;
    case "slider":
      return icon(r.icon) && text(r.label) && unit(r.value)
        ? { shape: "slider", icon: r.icon, label: r.label, value: r.value }
        : undefined;
    case "meter":
      return icon(r.icon) && text(r.label) && unit(r.value) && text(r.caption)
        ? { shape: "meter", icon: r.icon, label: r.label, value: r.value, caption: r.caption }
        : undefined;
    case "launcher":
      return readLauncher(r);
    case "lyrics":
      return readLyrics(r);
    case "metrics":
      return readMetrics(r);
    default:
      return undefined;
  }
}
