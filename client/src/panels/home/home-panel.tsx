import { LayoutGrid, SquarePen } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { reportFrames } from "../../api/diag.ts";
import { reportScale } from "../../api/drag.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { DUR, exit } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { MissingTile } from "../../widgets/missing-tile.tsx";
import type { WidgetRegistry } from "../../widgets/registry.ts";
import { WidgetTile } from "../../widgets/widget-tile.tsx";
import { addItem, emptyCells, moveItem, nextResizeSize, pickResizeSize, removeItem, resizeItem } from "./edit-grid.ts";
import { DragLayer, DropFrame, Slots } from "./edit-layer.tsx";
import {
  contentBounds,
  fillHomeGrid,
  fitViewTransform,
  type GridSpec,
  HOME_GRID,
  HOME_GRID_MAX,
  type HomeItem,
  pageSize,
  placeItems,
  placeMissing,
} from "./grid.ts";
import { useExternalDrop } from "./use-external-drop.ts";
import { useTileDrag } from "./use-tile-drag.ts";

/** 首页能编辑时交进来的（客户端里有；固定在桌面的小窗口里没有，只看） */
export interface HomeEdit {
  editing: boolean;
  setEditing(editing: boolean): void;
  save(items: readonly HomeItem[]): void;
}

interface HomePanelProps {
  registry: WidgetRegistry;
  layout: readonly HomeItem[];
  edit?: HomeEdit;
  /** 是否在桌面固定小窗口里（紧贴内容放大填满小窗；主窗口浏览器模式则按视觉居中与舒展留白排布） */
  pinned?: boolean;
}

/** 退出编辑的那段淡出播多久（--dur-2 × 0.6 = 120ms，多给一点余量再卸载） */
const LEAVE_MS = 140;

/**
 * 首页：客户端打开后的第一屏（product.md 第 34、78 条）。客户端里的首页按面板大小动态铺满格子，
 * 既保住所有已摆组件又不留上下/左右黑带；固定在桌面的小窗口则紧贴实际组件边界缩放。
 * 缩放只改 transform，拖着改面板大小时不重排、不重画组件。
 * 编辑（第 48、50、77 条）：底下正中的按钮进出；空格子画成虚线框，组件左上角冒出减号、右下角冒出弧形缩放手柄，
 * 拖着换位置或改尺寸，只能放空格子。摆法里认不出的组件画成淡格子，存的时候原样留着，装回来还在原处。
 */
export function HomePanel({ registry, layout, edit, pinned = false }: HomePanelProps) {
  const { t } = useT();
  const paneRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [grid, setGrid] = useState<GridSpec>(() => (edit ? HOME_GRID : HOME_GRID_MAX));
  const page = useMemo(() => pageSize(grid), [grid]);
  const items = useMemo(() => placeItems(layout, registry.sizesOf, grid), [layout, registry, grid]);
  // 认不出的组件（插件停用了）画成「已停用」的淡格子，也占着格子；改摆法时一起算
  const missing = useMemo(() => placeMissing(layout, items, grid), [layout, items, grid]);
  const visible = useMemo(() => [...items, ...missing], [items, missing]);
  const editing = edit?.editing ?? false;
  // 退出编辑时在同一次渲染内切到 leaving，不让 DOM 先卸载再重挂，保证角标与虚线框能从当前插值状态反向收回（08-motion §5）
  const [prevEditing, setPrevEditing] = useState(editing);
  const [leaving, setLeaving] = useState(false);
  if (editing !== prevEditing) {
    setPrevEditing(editing);
    setLeaving(!editing);
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(false), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [leaving]);
  const chrome = editing || leaving;
  // 进出编辑时量帧（docs/rules/08-motion.md §2）：第一次进编辑曾经卡到 146ms（现建组件库窗口）
  const firstRun = useRef(true);
  useEffect(() => {
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    if (reducedMotion()) return;
    const start = performance.now();
    const meter = new FrameMeter(editing ? "home-edit-enter" : "home-edit-leave", start);
    let raf = 0;
    const loop = (now: number) => {
      meter.tick(now);
      if (now - start < 400) raf = requestAnimationFrame(loop);
      else reportFrames(meter.finish());
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [editing]);

  /** 改完的可见项 + 认不出、没画的那些原样留着 */
  const save = (next: readonly HomeItem[]) => {
    const hidden = layout.filter((raw) => !visible.some((i) => i.key === raw.key));
    edit?.save([...next, ...hidden]);
  };
  const drag = useTileDrag({
    pageRef,
    grid,
    items: visible,
    onMove: (key, to) => save(moveItem(visible, key, to)),
  });
  const slots = useMemo(() => (chrome ? emptyCells(visible, grid) : []), [chrome, visible, grid]);
  // 从组件库拖过来的：开始时报一下首页现在的倍数（影子到首页上按它画），松手放得下就加进来
  const drop = useExternalDrop({
    place: "home",
    gridRef: pageRef,
    grid,
    items: visible,
    registry,
    onStart: () => reportScale(Number(pageRef.current?.dataset.scale ?? "1")),
    onDrop: (widget, size, at) => {
      const next = addItem(visible, widget, size, grid, at);
      if (!next) return undefined;
      save(next);
      return next.at(-1)?.key;
    },
  });

  const remove = (key: string) => {
    const tile = pageRef.current?.querySelector<HTMLElement>(`[data-key="${key}"]`);
    const done = () => save(removeItem(visible, key));
    if (!tile || reducedMotion()) return done();
    tile
      .animate([{ opacity: 1 }, { opacity: 0, transform: "scale(0.8)" }], {
        duration: exit(DUR[2]),
        easing: "ease-in",
        fill: "forwards",
      })
      .finished.then(done, done);
  };

  // Esc 退出编辑（拖着的时候 Esc 先由拖动接走，只取消这一次拖）
  const setEditing = edit?.setEditing;
  useEffect(() => {
    if (!editing || !setEditing) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setEditing(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editing, setEditing]);

  // 客户端里的首页按面板尺寸动态铺满格子，不留上下/左右黑带（product.md 第 78 条），进出编辑位置零跳变；
  // 固定在桌面的只读小窗口紧贴实际组件边界放大；浏览器 / 手机主窗口则限制最大倍率并采用光学居中，避免内容过大或压底
  const pinnedBounds = useMemo(() => (edit ? undefined : contentBounds(visible, grid)), [edit, visible, grid]);
  const hasEdit = Boolean(edit);
  const margin = hasEdit ? 12 : pinned ? 10 : 36;

  useLayoutEffect(() => {
    const pane = paneRef.current;
    const pageEl = pageRef.current;
    if (!pane || !pageEl) return;
    const fit = () => {
      if (pane.clientWidth <= 0 || pane.clientHeight <= 0) return;
      if (hasEdit) {
        const next = fillHomeGrid({ width: pane.clientWidth, height: pane.clientHeight }, layout, margin);
        pageEl.style.transform = `translate(${next.tx}px, ${next.ty}px) scale(${next.scale})`;
        pageEl.dataset.scale = next.scale.toFixed(3);
        setGrid((prev) => (prev.cols === next.grid.cols && prev.rows === next.grid.rows ? prev : next.grid));
        return;
      }
      if (!pinnedBounds) return;
      const webMargin = pane.clientWidth < 520 ? 16 : margin;
      const { tx, ty, scale } = fitViewTransform(
        { width: pane.clientWidth, height: pane.clientHeight },
        pinnedBounds,
        pinned ? { margin: 10, min: 0.2, max: 2 } : { margin: webMargin, min: 0.2, max: 1.35, anchorY: 0.45 },
      );
      pageEl.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
      pageEl.dataset.scale = scale.toFixed(3);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [hasEdit, pinned, layout, pinnedBounds, margin]);

  return (
    <div
      className="relative h-full overflow-hidden bg-background text-foreground [background-image:var(--panel-glow)]"
      ref={paneRef}
    >
      {/* 整页按 44 的格子排好，左上角为缩放原点；位置和缩放都只写在 transform 上（上面的 fit），只动 transform。
          不写 will-change：transform 只在窗口大小变时写一次、没有动画，常驻一个整页大的合成层还会逼着压在它上面的
          整窗元素也各占一层（无头浏览器列出来的，adr-035 补记） */}
      <div
        className="absolute top-0 left-0 origin-top-left"
        ref={pageRef}
        style={{ width: page.width, height: page.height }}
      >
        <div
          className="grid h-full"
          style={{
            gridTemplateColumns: `repeat(${grid.cols}, ${grid.cell}px)`,
            gridTemplateRows: `repeat(${grid.rows}, ${grid.cell}px)`,
            gap: grid.gap,
          }}
        >
          {chrome ? <Slots cells={slots} leaving={leaving} /> : null}
          {items.map((item, order) => {
            const spec = registry.get(item.widget);
            if (!spec) return null;
            return (
              <WidgetTile
                key={item.key}
                spec={spec}
                item={item}
                order={order}
                edit={
                  editing
                    ? {
                        onRemove: () => remove(item.key),
                        onGrab: (event) => drag.grab(event, item),
                        onResize: (targetW, targetH) => {
                          const rect = pickResizeSize(visible, item, spec.sizes, targetW, targetH, grid);
                          if (
                            !rect ||
                            (rect.x === item.x && rect.y === item.y && rect.w === item.w && rect.h === item.h)
                          )
                            return;
                          save(resizeItem(visible, item.key, rect));
                        },
                        onCycleSize: () => {
                          const rect = nextResizeSize(visible, item, spec.sizes, grid);
                          if (rect) save(resizeItem(visible, item.key, rect));
                        },
                        lifted: drag.dragging?.key === item.key,
                      }
                    : leaving
                      ? {
                          onRemove: () => {},
                          onGrab: () => {},
                          onResize: () => {},
                          onCycleSize: () => {},
                          lifted: false,
                          leaving: true,
                        }
                      : undefined
                }
              />
            );
          })}
          {missing.map((item) => (
            <MissingTile
              key={item.key}
              item={item}
              leaving={leaving}
              onRemove={chrome ? () => remove(item.key) : undefined}
            />
          ))}
        </div>
        {drop.incoming ? <DropFrame item={drop.incoming} grid={grid} frameRef={drop.frameRef} /> : null}
        {drag.dragging ? (
          <DragLayer
            item={drag.dragging}
            registry={registry}
            grid={grid}
            ghostRef={drag.ghostRef}
            frameRef={drag.frameRef}
          />
        ) : null}
      </div>
      {visible.length === 0 && !chrome ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <span className="grid size-11 place-items-center rounded-2xl bg-secondary/70 text-muted-foreground ring-1 ring-inset ring-border">
            <LayoutGrid className="size-5" aria-hidden />
          </span>
          <p className="text-sm text-muted-foreground">{t("shell:home.empty")}</p>
          {edit ? (
            <Tip label={t("shell:home.edit")}>
              <Button
                variant="default"
                size="icon"
                aria-label={t("shell:home.edit")}
                onClick={() => edit.setEditing(true)}
              >
                <SquarePen />
              </Button>
            </Tip>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
