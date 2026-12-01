import { everyMinute } from "../every-minute.ts";
import type { WidgetSpec } from "../registry.ts";

/** 时钟：现在几点、今天几号。演示组件，和业务无关。日期按当前语言的习惯写 */
export const CLOCK: WidgetSpec = {
  id: "demo.clock",
  name: "widgets:clock.name",
  description: "widgets:clock.description",
  sizes: [
    { w: 4, h: 3 },
    { w: 2, h: 1 },
  ],
  demo: true,
  view: (size, { locale }) => {
    const now = new Date();
    const value = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(now);
    if (size.h < 2) return { shape: "figure", value };
    const caption = new Intl.DateTimeFormat(locale, {
      month: "long",
      day: "numeric",
      weekday: "short",
    }).format(now);
    return { shape: "figure", value, caption };
  },
  subscribe: everyMinute,
};
