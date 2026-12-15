/**
 * 点进插件页面（iframe）也算「点了外面」。插件页面是独立的网页，鼠标在里面按下，事件只到插件那一页，
 * 外壳的 document 收不到——下拉菜单、弹出框、右键菜单都靠 document 上的按下事件判断「点了外面就关」，
 * 于是开着菜单去点文件树、预览，菜单一直不关（主人 2026-12-15 截图：「为什么我点击其他区域不会自动关闭啊」）。
 *
 * 点进 iframe 时外壳窗口会失去焦点，焦点落到那个 iframe 元素上：这时替它在外壳里补一次按下（在 iframe 元素上派发、
 * 冒泡到 document），弹出层就照常当成点了外面。只在焦点确实落进 iframe 时补；切到别的应用（焦点不在 iframe 上）不补，
 * 免得一切走菜单就没了。
 */

interface Target {
  tagName: string;
  dispatchEvent(event: unknown): boolean;
}
interface Win {
  addEventListener(type: "blur", fn: () => void): void;
  removeEventListener(type: "blur", fn: () => void): void;
}
interface Doc {
  activeElement: unknown;
}

/** 补哪几个事件：base-ui 的「点外面」看 pointerdown / mousedown，有的看 click，按真实点击的顺序都补上 */
export const PRESS_EVENTS = ["pointerdown", "mousedown", "pointerup", "mouseup", "click"] as const;

/** 焦点落进了 iframe 就返回它，否则 null */
export function focusedFrame(doc: Doc): Target | null {
  const el = doc.activeElement as Target | null;
  return el && el.tagName === "IFRAME" ? el : null;
}

/**
 * 装上，返回卸载函数。`make` 按事件名造事件（入口里造 PointerEvent / MouseEvent，测试里换成假的）。
 * 失焦当下 activeElement 有时还没换到 iframe，等一个任务再看
 */
export function pressOnFrameFocus(
  win: Win,
  doc: Doc,
  make: (type: (typeof PRESS_EVENTS)[number]) => unknown,
  later: (fn: () => void) => void = (fn) => setTimeout(fn, 0),
): () => void {
  const onBlur = () =>
    later(() => {
      const frame = focusedFrame(doc);
      if (frame) for (const type of PRESS_EVENTS) frame.dispatchEvent(make(type));
    });
  win.addEventListener("blur", onBlur);
  return () => win.removeEventListener("blur", onBlur);
}
