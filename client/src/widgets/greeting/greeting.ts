import { everyMinute } from "../every-minute.ts";
import type { WidgetSpec } from "../registry.ts";

/** 几点算哪一段：词条的键 */
export function greetingKey(hour: number): string {
  if (hour < 5) return "widgets:greeting.night";
  if (hour < 11) return "widgets:greeting.morning";
  if (hour < 13) return "widgets:greeting.noon";
  if (hour < 18) return "widgets:greeting.afternoon";
  return "widgets:greeting.evening";
}

/** 问候：按时段打招呼并显示今天的完整日期（id 保留 demo.greeting 兼容已有存盘摆法） */
export const GREETING: WidgetSpec = {
  id: "demo.greeting",
  name: "widgets:greeting.name",
  description: "widgets:greeting.description",
  sizes: [
    { w: 8, h: 2 },
    { w: 12, h: 2 },
    { w: 16, h: 2 },
  ],
  places: ["home"],
  view: (_size, { locale, t }) => {
    const now = new Date();
    const note = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "long",
      day: "numeric",
      weekday: "long",
    }).format(now);
    return {
      shape: "heading",
      title: t(greetingKey(now.getHours())),
      note,
    };
  },
  subscribe: everyMinute,
};
