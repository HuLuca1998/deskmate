import type { HomeItem } from "../../panels/home/grid.ts";
import type { WidgetRegistry, WidgetSpec } from "../registry.ts";

/**
 * 演示组件：只为把「组件登记 → 按格子摆 → 等比缩放」这条路走通，和业务无关。
 * 真正的组件以后由插件提供（docs/adr-004-插件接口.md §8）。
 */

function hello(hour: number): string {
  if (hour < 5) return "夜深了";
  if (hour < 11) return "早上好";
  if (hour < 13) return "中午好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

/** 每到整分钟叫一次 notify；时钟只显示到分钟，没必要每秒重画 */
function everyMinute(notify: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const schedule = () => {
    const now = new Date();
    const wait = (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
    timer = setTimeout(() => {
      notify();
      schedule();
    }, wait + 20);
  };
  schedule();
  return () => clearTimeout(timer);
}

const pad = (n: number) => String(n).padStart(2, "0");

export const GREETING: WidgetSpec = {
  id: "demo.greeting",
  name: "问候",
  description: "按时间打个招呼。演示组件。",
  sizes: [{ w: 16, h: 2 }],
  demo: true,
  view: () => ({
    shape: "heading",
    title: hello(new Date().getHours()),
    note: "这是正式骨架的演示首页：组件只按格子摆，整页跟着面板等比放大缩小。",
  }),
  subscribe: everyMinute,
};

export const CLOCK: WidgetSpec = {
  id: "demo.clock",
  name: "时钟",
  description: "现在几点、今天几号。演示组件。",
  sizes: [
    { w: 4, h: 3 },
    { w: 2, h: 1 },
  ],
  demo: true,
  view: (size) => {
    const now = new Date();
    const value = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    if (size.h < 2) return { shape: "figure", value };
    const week = "日一二三四五六".charAt(now.getDay());
    return {
      shape: "figure",
      value,
      caption: `${now.getMonth() + 1} 月 ${now.getDate()} 日 · 周${week}`,
    };
  },
  subscribe: everyMinute,
};

export function registerDemoWidgets(registry: WidgetRegistry): void {
  registry.register(GREETING);
  registry.register(CLOCK);
}

/**
 * 首页的演示摆法。格子是 21×13，往里收一点（product.md 第 51 条：四周空出来的格子留给主人自己加）。
 * 摆法由谁来定（AI 按工作状态换、主人钉住）还没做，见 adr-004 §11。
 */
export const DEMO_LAYOUT: HomeItem[] = [
  { key: "greeting", widget: GREETING.id, x: 2, y: 1, w: 16, h: 2 },
  { key: "clock", widget: CLOCK.id, x: 2, y: 3, w: 4, h: 3 },
  { key: "clock-small", widget: CLOCK.id, x: 6, y: 3, w: 2, h: 1 },
];
