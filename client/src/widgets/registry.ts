import type { CellSize, GridSpec } from "../panels/home/grid.ts";

/**
 * 组件登记处（docs/adr-004-插件接口.md §8）：组件只交数据——占几格、现在该显示什么，
 * 画成什么样由界面层决定。以后插件经 ctx 往这里登记；现在只有界面层自带的演示组件。
 */

/**
 * 组件交来的「现在该显示什么」。样式的集合由界面层维护，会跟着设计变；
 * 组件只挑一种样式、给文字和数字，不带任何画界面的代码。
 */
export type WidgetView =
  /** 一行大字加一行说明，比如问候 */
  | { shape: "heading"; title: string; note?: string }
  /** 一个醒目的数，比如时间 */
  | { shape: "figure"; value: string; caption?: string };

export interface WidgetSpec {
  /** 全局唯一，比如 "demo.clock"；以后插件的组件带插件的前缀 */
  id: string;
  /** 组件库里显示的名字 */
  name: string;
  /** 写给 AI 看：显示什么、什么情况下值得放到前面（adr-004 §11） */
  description: string;
  /** 支持占几格，至少一种 */
  sizes: readonly CellSize[];
  /** 演示用的组件，界面上会标出来 */
  demo?: boolean;
  /** 在这个尺寸下现在该显示什么 */
  view(size: CellSize): WidgetView;
  /** 内容变了就调 notify，界面层重新来取；返回停止的函数 */
  subscribe?(notify: () => void): () => void;
}

const ID = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/;

export class WidgetRegistry {
  private readonly specs = new Map<string, WidgetSpec>();
  private readonly grid: GridSpec;

  constructor(grid: GridSpec) {
    this.grid = grid;
  }

  /**
   * 登记一个组件，返回取消登记的函数。组件是自己人写的代码，登记错了是写错了，
   * 直接抛错让它在启动时就暴露出来。
   */
  register(spec: WidgetSpec): () => void {
    if (!ID.test(spec.id)) throw new Error(`组件编号不合规矩：${spec.id}`);
    if (this.specs.has(spec.id)) throw new Error(`组件编号重复：${spec.id}`);
    if (spec.sizes.length === 0) throw new Error(`组件没有尺寸：${spec.id}`);
    for (const { w, h } of spec.sizes) {
      const fits =
        Number.isInteger(w) &&
        Number.isInteger(h) &&
        w >= 1 &&
        h >= 1 &&
        w <= this.grid.cols &&
        h <= this.grid.rows;
      if (!fits) throw new Error(`组件尺寸放不进首页：${spec.id} ${w}×${h}`);
    }
    this.specs.set(spec.id, spec);
    return () => {
      if (this.specs.get(spec.id) === spec) this.specs.delete(spec.id);
    };
  }

  get(id: string): WidgetSpec | undefined {
    return this.specs.get(id);
  }

  list(): WidgetSpec[] {
    return [...this.specs.values()];
  }

  sizesOf = (id: string): readonly CellSize[] | undefined =>
    this.specs.get(id)?.sizes;
}
