import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { reportFrames } from "../../api/diag.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { DUR } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { type Cell, canPlace, cellNear } from "./edit-grid.ts";
import type { GridSpec, HomeItem } from "./grid.ts";

/** 按下后挪多远才算开始拖（格子坐标里的点）：点一下不会把组件抓起来 */
const START_DISTANCE = 4;
/** 影子最多歪多少度：跟着横向速度歪，停下来慢慢回正（product.md 第 53 条「拖动倾斜」） */
const MAX_TILT = 6;
const EASE_POP = "cubic-bezier(0.2, 0.9, 0.25, 1.06)";

interface Live {
  item: HomeItem;
  /** 按下的地方离组件左上角多远（格子坐标） */
  offset: { x: number; y: number };
  start: { x: number; y: number };
  started: boolean;
  left: number;
  top: number;
  tilt: number;
  push: number;
  cell: Cell;
  valid: boolean;
  raf: number;
  meter?: FrameMeter;
  /** 开着「减少动态效果」：按下那一刻读一次 */
  calm: boolean;
}

/**
 * 首页编辑时拖着换位置（product.md 第 30、50 条）：抓起来的原地留淡影，影子跟着鼠标、带阴影略放大、跟着速度歪；
 * 「放在这里」的框在格子之间滑；松手放得下就从影子的位置滑进格子，放不下就滑回原处。
 * 拖动中每一帧只写 transform，不让 React 重画（docs/rules/08-motion.md §1）。
 * page 是按格子坐标排、整体缩放过的那一层，鼠标位置按它现在的倍数换算。
 */
export function useTileDrag(opts: {
  pageRef: RefObject<HTMLElement | null>;
  grid: GridSpec;
  items: readonly HomeItem[];
  onMove(key: string, to: Cell): void;
}) {
  const [dragging, setDragging] = useState<HomeItem | undefined>(undefined);
  const ghostRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const live = useRef<Live | undefined>(undefined);
  const latest = useRef(opts);
  latest.current = opts;
  const step = opts.grid.cell + opts.grid.gap;

  const toPage = useCallback((clientX: number, clientY: number) => {
    const page = latest.current.pageRef.current;
    if (!page) return { x: 0, y: 0 };
    const rect = page.getBoundingClientRect();
    const scale = Number(page.dataset.scale ?? "1") || 1;
    return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
  }, []);

  /** 每一帧：影子跟到鼠标、慢慢回正，框滑到最近的那一格 */
  const paint = useCallback(() => {
    const l = live.current;
    if (!l) return;
    l.meter?.tick(performance.now());
    l.tilt += (l.push - l.tilt) * 0.2;
    l.push *= 0.85;
    const ghost = ghostRef.current;
    // 「减少动态效果」（08-motion §6）：影子只跟着手走，不倾斜、不放大
    if (ghost)
      ghost.style.transform = l.calm
        ? `translate(${l.left}px, ${l.top}px)`
        : `translate(${l.left}px, ${l.top}px) rotate(${l.tilt.toFixed(2)}deg) scale(1.04)`;
    const frame = frameRef.current;
    if (frame) {
      frame.style.transform = `translate(${l.cell.x * step}px, ${l.cell.y * step}px)`;
      frame.toggleAttribute("data-bad", !l.valid);
    }
    l.raf = requestAnimationFrame(paint);
  }, [step]);

  const finish = useCallback(
    (drop: boolean) => {
      const l = live.current;
      if (!l) return;
      live.current = undefined;
      cancelAnimationFrame(l.raf);
      if (l.meter) reportFrames(l.meter.finish());
      if (!l.started) return;
      const ghost = ghostRef.current;
      const still = reducedMotion();
      if (drop && l.valid) {
        // 放得下：先落位，再让那一格从影子的位置滑进来（FLIP）
        const from = { x: l.left - l.cell.x * step, y: l.top - l.cell.y * step };
        latest.current.onMove(l.item.key, l.cell);
        setDragging(undefined);
        if (still) return;
        requestAnimationFrame(() => {
          const tile = latest.current.pageRef.current?.querySelector<HTMLElement>(`[data-key="${l.item.key}"]`);
          tile?.animate([{ transform: `translate(${from.x}px, ${from.y}px) scale(1.06)` }, { transform: "none" }], {
            duration: DUR[3],
            easing: EASE_POP,
          });
        });
        return;
      }
      // 放不下或取消：影子滑回原处再消失
      if (!ghost || still) {
        setDragging(undefined);
        return;
      }
      ghost
        .animate(
          [
            { transform: ghost.style.transform },
            { transform: `translate(${l.item.x * step}px, ${l.item.y * step}px) rotate(0deg) scale(1)` },
          ],
          { duration: DUR[3], easing: EASE_POP, fill: "forwards" },
        )
        .finished.then(
          () => setDragging(undefined),
          () => setDragging(undefined),
        );
    },
    [step],
  );

  useEffect(() => {
    const move = (event: PointerEvent) => {
      const l = live.current;
      if (!l) return;
      const p = toPage(event.clientX, event.clientY);
      if (!l.started) {
        if (Math.hypot(p.x - l.start.x, p.y - l.start.y) < START_DISTANCE) return;
        l.started = true;
        l.meter = reducedMotion() ? undefined : new FrameMeter("home-drag", performance.now());
        setDragging(l.item);
        l.raf = requestAnimationFrame(paint);
      }
      const left = p.x - l.offset.x;
      l.push = Math.max(-MAX_TILT, Math.min(MAX_TILT, l.push + (left - l.left) * 0.5));
      l.left = left;
      l.top = p.y - l.offset.y;
      const { grid, items } = latest.current;
      l.cell = cellNear(l.left, l.top, l.item, grid);
      l.valid = canPlace(items, l.item, l.cell, grid, l.item.key);
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && live.current?.started) {
        event.stopPropagation();
        finish(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
    };
  }, [toPage, paint, finish]);

  /** 组件格按下时调：记下从哪儿抓的，挪出几个点才真的开始拖 */
  const grab = useCallback(
    (event: React.PointerEvent<HTMLElement>, item: HomeItem) => {
      if (event.button !== 0 || live.current) return;
      event.preventDefault();
      const p = toPage(event.clientX, event.clientY);
      live.current = {
        item,
        offset: { x: p.x - item.x * step, y: p.y - item.y * step },
        start: p,
        started: false,
        left: item.x * step,
        top: item.y * step,
        tilt: 0,
        push: 0,
        cell: { x: item.x, y: item.y },
        valid: true,
        raf: 0,
        calm: reducedMotion(),
      };
    },
    [toPage, step],
  );

  return { dragging, grab, ghostRef, frameRef };
}
