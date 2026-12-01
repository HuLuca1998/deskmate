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

/** 问候：按时间打个招呼。演示组件，和业务无关 */
export const GREETING: WidgetSpec = {
  id: "demo.greeting",
  name: "widgets:greeting.name",
  description: "widgets:greeting.description",
  sizes: [{ w: 16, h: 2 }],
  demo: true,
  view: (_size, { t }) => ({
    shape: "heading",
    title: t(greetingKey(new Date().getHours())),
    note: t("widgets:greeting.note"),
  }),
  subscribe: everyMinute,
};
