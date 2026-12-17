import { ISLAND_GRID_LIMITS } from "../../../server/src/contract/island.ts";
import type { CellSize, GridSpec } from "../panels/home/grid.ts";

/**
 * 组件登记处（docs/adr-004-插件接口.md §8）：组件只交数据——占几格、现在该显示什么，
 * 画成什么样由界面层决定。以后插件经 ctx 往这里登记；现在只有界面层自带的演示组件。
 */

/**
 * 组件交来的「现在该显示什么」。样式的集合由界面层维护，会跟着设计变；
 * 组件只挑一种样式、给文字和数字，不带任何画界面的代码。
 */
/**
 * 组件能挑的图标：只给名字，图长什么样由界面层定（widgets/views/icons.ts）。
 * 插件也只能从这张表里挑，不能塞自己的图（adr-004 §8）。
 */
export type IconName =
  | "moon"
  | "wifi"
  | "bluetooth"
  | "volume"
  | "sun"
  | "battery"
  | "folder"
  | "globe"
  | "terminal"
  | "settings"
  | "music";

export type WidgetView =
  /** 一行大字加一行说明，比如问候 */
  | { shape: "heading"; title: string; note?: string }
  /** 一个醒目的数，比如时间 */
  | { shape: "figure"; value: string; caption?: string }
  /**
   * 正在播放：歌名、歌手、播没播、封面（data URL）。进度和 contract/media.ts 同一种写法：在 atMs 那一刻
   * 播到 positionMs、按 rate 往后走，界面每帧自己推算（durationMs 为 0 是不知道总长）。
   * available 为 false 是这台电脑读不到播放信息：整格照常画，按钮置灰
   */
  | {
      shape: "media";
      title: string;
      artist: string;
      playing: boolean;
      positionMs: number;
      durationMs: number;
      atMs: number;
      rate: number;
      artwork?: string;
      available: boolean;
    }
  /** 一个开关，比如勿扰；label 是它叫什么，note 是现在的状态 */
  | { shape: "toggle"; icon: IconName; label: string; note: string; on: boolean }
  /** 一条能拖的滑杆，比如音量；value 0～1 */
  | { shape: "slider"; icon: IconName; label: string; value: number }
  /** 一排可以点的入口，比如打开某个 app */
  | { shape: "launcher"; items: readonly { id: string; icon: IconName; label: string }[] }
  /** 一个读数加一条进度，比如电量；value 0～1 */
  | { shape: "meter"; icon: IconName; label: string; value: number; caption: string }
  /**
   * 歌词（docs/adr-010-歌词插件.md §4，product.md 第 73 条）：当前这句（可带逐字时间）、可选上一句与第二行；
   * - transparent：纯透明无底无框，只显示歌词（适合常驻在灵动岛顶栏）
   * - controls：显示专辑封面、歌名歌手与切歌按钮（5×2 / 6×3 播放+歌词一体化卡片）
   * 进度写法和正在播放一样，界面按 positionMs + (现在 − atMs) × rate 往后推。
   * lines（插件接口 3.0）：整首带时间的歌词，界面按进度自己挑当前句、上一句、下一句。
   * trackKey：这份歌词是哪首歌的（正在播放的 trackKey）。和正在播放对得上时界面用正在播放的实时进度，
   * 暂停、拖进度不用插件再交；对不上（已经换歌、插件还没交新的）就先不显示——插件换歌时交一次就行
   */
  | {
      shape: "lyrics";
      line: { text: string; words?: readonly { text: string; startMs: number; endMs: number }[] };
      prev?: string;
      next?: string;
      lines?: readonly {
        text: string;
        startMs: number;
        words?: readonly { text: string; startMs: number; endMs: number }[];
        /** 唱这一句时上一行 / 下一行显示什么（译文这类）；不写取前后一句，空串不显示 */
        prev?: string;
        next?: string;
      }[];
      trackKey?: string;
      transparent?: boolean;
      controls?: boolean;
      positionMs: number;
      atMs: number;
      rate: number;
    }
  /**
   * 通用多指标仪表样式（docs/adr-015 §4）：1×1 正圆单环、n×1 真胶囊横向快览、2×2/4×2/6×3 环形表与趋势迷你图；
   * 首页与灵动岛（含常驻顶行）均可摆放，支持拖放弧形手柄实时变形。
   */
  | {
      shape: "metrics";
      title: string;
      subtitle?: string;
      items: readonly {
        label: string;
        value: string;
        sub?: string;
        ratio?: number;
        tone?: "accent" | "ok" | "warn" | "danger" | "muted";
        spark?: readonly number[];
      }[];
    }
  /**
   * 插件的页面组件（docs/adr-009-外来插件与热安装.md §5）：沙箱 iframe 里的插件页面，外框由界面层画。
   * 只有界面层自己登记插件组件时给，插件交来的数据里不收这一种（widgets/read-view.ts）
   */
  | { shape: "page"; plugin: string; src: string };

/** 主人在组件上做的事：界面层收到点击、拖动，翻成这几种交给组件 */
export type WidgetAction = { type: "toggle" } | { type: "set"; value: number } | { type: "press"; id: string };

/** 界面层交给组件的：当前语言，和翻译用的函数 */
export interface WidgetContext {
  locale: string;
  t(key: string, params?: Record<string, unknown>): string;
}

export interface WidgetSpec {
  /** 全局唯一，比如 "demo.clock"；以后插件的组件带插件的前缀 */
  id: string;
  /** 组件库里显示的名字：词条的键（widgets:<名>.name），界面层翻译；插件的组件直接是插件给的字 */
  name: string;
  /**
   * 组件库里这一组的显示名（直接是字，不是词条键）：插件登记组件时填插件清单里的 name。
   * 不填的组（system、demo）用词条 shell:library.group.<前缀>。
   */
  groupName?: string;
  /** 写给 AI 看：显示什么、什么情况下值得放到前面（adr-004 §11）。词条的键 */
  description: string;
  /** 支持占几格，至少一种 */
  sizes: readonly CellSize[];
  /**
   * 能放在哪：首页、灵动岛。不写就是两处都行；插件的「页面组件」（沙箱 iframe）只能放首页（adr-009 §5）。
   * 组件库里拖到不收它的地方会被拒绝。
   */
  places?: readonly ("home" | "island")[];
  /** 在这个尺寸下现在该显示什么。文字用 ctx.t 翻好再交（docs/rules/14-i18n.md） */
  view(size: CellSize, ctx: WidgetContext): WidgetView;
  /** 内容变了就调 notify，界面层重新来取；返回停止的函数 */
  subscribe?(notify: () => void): () => void;
  /** 主人点了、拖了；组件改完自己的状态后照常 notify */
  act?(action: WidgetAction): void;
}

const ID = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

export class WidgetRegistry {
  private readonly specs = new Map<string, WidgetSpec>();
  private readonly listeners = new Set<() => void>();
  private readonly grid: GridSpec;

  constructor(grid: GridSpec) {
    this.grid = grid;
  }

  /**
   * 登记一个组件，返回取消登记的函数。组件是自己人写的代码，登记错了是写错了，
   * 直接抛错让它在启动时就暴露出来。
   */
  register(spec: WidgetSpec): () => void {
    if (!ID.test(spec.id)) throw new Error(`widget id is malformed: ${spec.id}`);
    if (this.specs.has(spec.id)) throw new Error(`widget id is duplicated: ${spec.id}`);
    if (spec.sizes.length === 0) throw new Error(`widget has no size: ${spec.id}`);
    for (const { w, h } of spec.sizes) {
      const fits =
        Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1 && w <= this.grid.cols && h <= this.grid.rows;
      if (!fits) throw new Error(`widget size does not fit the grid: ${spec.id} ${w}x${h}`);
    }
    this.specs.set(spec.id, spec);
    this.changed();
    return () => {
      if (this.specs.get(spec.id) !== spec) return;
      this.specs.delete(spec.id);
      this.changed();
    };
  }

  /**
   * 登记、撤销了组件就通知（插件在运行时增减组件，adr-009）：组件库、首页、岛按这个重新取 list()。
   * 返回停止的函数。
   */
  subscribe(notify: () => void): () => void {
    this.listeners.add(notify);
    return () => this.listeners.delete(notify);
  }

  private changed(): void {
    for (const notify of this.listeners) notify();
  }

  get(id: string): WidgetSpec | undefined {
    return this.specs.get(id);
  }

  list(): WidgetSpec[] {
    return [...this.specs.values()];
  }

  sizesOf = (id: string): readonly CellSize[] | undefined => this.specs.get(id)?.sizes;
}

/** 灵动岛上的格子最多多大：设置里列数、行数能调到的最大 */
const ISLAND_MAX = { w: ISLAND_GRID_LIMITS.maxCols, h: ISLAND_GRID_LIMITS.maxRows };

/** 这个组件（这个尺寸）能不能放到这一处：组件自己说的 places，加上岛上格子放不放得下 */
export function canGoOn(spec: WidgetSpec, place: "home" | "island", size?: CellSize): boolean {
  if (spec.places && !spec.places.includes(place)) return false;
  if (place !== "island") return true;
  const fits = (s: CellSize) => s.w <= ISLAND_MAX.w && s.h <= ISLAND_MAX.h;
  return size ? fits(size) : spec.sizes.some(fits);
}

/** 组件库里的分类：按 id 的前缀（system.、demo.，插件的是插件 id） */
export function categoryOf(spec: WidgetSpec): string {
  return spec.id.slice(0, spec.id.indexOf("."));
}
