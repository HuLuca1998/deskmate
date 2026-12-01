/**
 * 固定到桌面的面板（product.md 第 42、59 条）：哪些面板被拿出来、成了置顶的小窗口。
 * 面板的名字只查格式，不认具体是哪些——内核不认识面板（docs/rules/04-kernel.md）。
 */

/** 面板名的格式：小写开头的字母串，不太长 */
const PANEL_ID = /^[a-z][a-zA-Z0-9]{0,31}$/;

export function readPanelId(raw: unknown): string | undefined {
  return typeof raw === "string" && PANEL_ID.test(raw) ? raw : undefined;
}

/** 固定着的面板列表（接口的回复、pins.changed 的内容）：外形不对的项丢掉，重复的只留一个 */
export function readPins(raw: unknown): string[] {
  const list =
    typeof raw === "object" && raw !== null
      ? (raw as Record<string, unknown>).panels
      : undefined;
  if (!Array.isArray(list)) return [];
  return [
    ...new Set(
      list.map(readPanelId).filter((id): id is string => id !== undefined),
    ),
  ];
}
