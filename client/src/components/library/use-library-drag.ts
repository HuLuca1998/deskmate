import { useCallback, useEffect, useRef } from "react";
import type { DragPhase } from "../../../../server/src/contract/drag.ts";
import { reportDrag } from "../../api/drag.ts";
import type { CellSize } from "../../panels/home/grid.ts";

/** 按下后挪多远（屏幕点）才算开始拖：点一下还是「放到首页」 */
const START_DISTANCE = 4;

interface Live {
  widget: string;
  size: CellSize;
  start: { x: number; y: number };
  last: { x: number; y: number };
  started: boolean;
  card: HTMLElement;
}

/**
 * 从组件库窗口往外拖（contract/drag.ts）：按下时捉住鼠标（setPointerCapture），
 * 出了组件库窗口也照样收得到移动；把鼠标在屏幕上的位置报给主进程，影子、放置框由别的窗口画。
 * 拖过之后紧跟着的那次 click 不算「放到首页」。Esc 取消。
 */
export function useLibraryDrag() {
  const live = useRef<Live | undefined>(undefined);
  const dragged = useRef(false);

  const send = useCallback((phase: DragPhase, at: { x: number; y: number }) => {
    const l = live.current;
    if (!l) return;
    reportDrag({ phase, widget: l.widget, w: l.size.w, h: l.size.h, x: at.x, y: at.y });
  }, []);

  const finish = useCallback(
    (phase: "end" | "cancel") => {
      const l = live.current;
      if (!l) return;
      if (l.started) {
        send(phase, l.last);
        l.card.removeAttribute("data-dragging");
        dragged.current = true;
        // 紧跟着的 click 由 shouldIgnoreClick 吃掉；万一没有 click，下一轮事件循环清掉
        setTimeout(() => {
          dragged.current = false;
        }, 0);
      }
      live.current = undefined;
    },
    [send],
  );

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const l = live.current;
      if (!l) return;
      l.last = { x: event.screenX, y: event.screenY };
      if (!l.started) {
        if (Math.hypot(l.last.x - l.start.x, l.last.y - l.start.y) < START_DISTANCE) return;
        l.started = true;
        l.card.setAttribute("data-dragging", "");
        send("start", l.last);
        return;
      }
      send("move", l.last);
    };
    const up = () => finish("end");
    const cancel = () => finish("cancel");
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && live.current?.started) finish("cancel");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key);
    };
  }, [send, finish]);

  const begin = useCallback((event: React.PointerEvent<HTMLElement>, widget: string, size: CellSize) => {
    if (event.button !== 0) return;
    const card = event.currentTarget;
    card.setPointerCapture(event.pointerId);
    const at = { x: event.screenX, y: event.screenY };
    live.current = { widget, size, start: at, last: at, started: false, card };
  }, []);

  return { begin, shouldIgnoreClick: () => dragged.current };
}
