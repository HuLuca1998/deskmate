import { Check, SquarePen } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { reportFrames } from "../../api/diag.ts";
import { reportScale } from "../../api/drag.ts";
import { useT } from "../../i18n/use-t.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { DUR, exit } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { MissingTile } from "../../widgets/missing-tile.tsx";
import type { WidgetRegistry } from "../../widgets/registry.ts";
import { WidgetTile } from "../../widgets/widget-tile.tsx";
import { addItem, emptyCells, moveItem, removeItem } from "./edit-grid.ts";
import { DragLayer, DropFrame, Slots } from "./edit-layer.tsx";
import {
  contentBounds,
  fitViewTransform,
  HOME_GRID,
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
}

const PAGE = pageSize(HOME_GRID);
/** 退出编辑的那段淡出播多久（--dur-2 × 0.6 = 120ms，多给一点余量再卸载） */
const LEAVE_MS = 140;

/**
 * 首页：客户端打开后的第一屏（product.md 第 34 条）。整页是一张 21×13 的方格，
 * 放在面板正中，随面板等比放大缩小（第 47 条）。缩放只改 transform，
 * 拖着改面板大小时不重排、不重画组件。
 * 编辑（第 48、50 条）：底下正中的按钮进出；空格子画成虚线框，组件左上角冒出减号，拖着换位置，只能放空格子。
 * 摆法里认不出的组件（比如插件被撤掉了）不画，但存的时候原样留着，装回来还在原处。
 */
export function HomePanel({ registry, layout, edit }: HomePanelProps) {
  const { t } = useT();
  const paneRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const items = useMemo(() => placeItems(layout, registry.sizesOf, HOME_GRID), [layout, registry]);
  // 认不出的组件（插件停用了）画成「已停用」的淡格子，也占着格子；改摆法时一起算
  const missing = useMemo(() => placeMissing(layout, items, HOME_GRID), [layout, items]);
  const visible = useMemo(() => [...items, ...missing], [items, missing]);
  const editing = edit?.editing ?? false;
  // 退出编辑时虚线框、减号先播一段淡出缩小（退场 = 进场 × 0.6），播完再卸载（docs/rules/08-motion.md §3）
  const [leaving, setLeaving] = useState(false);
  const wasEditing = useRef(editing);
  useEffect(() => {
    const was = wasEditing.current;
    wasEditing.current = editing;
    if (!was || editing || reducedMotion()) {
      setLeaving(false);
      return;
    }
    setLeaving(true);
    const timer = setTimeout(() => setLeaving(false), LEAVE_MS);
    return () => clearTimeout(timer);
  }, [editing]);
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
    grid: HOME_GRID,
    items: visible,
    onMove: (key, to) => save(moveItem(visible, key, to)),
  });
  const slots = useMemo(() => (chrome ? emptyCells(visible, HOME_GRID) : []), [chrome, visible]);
  // 从组件库拖过来的：开始时报一下首页现在的倍数（影子到首页上按它画），松手放得下就加进来
  const drop = useExternalDrop({
    place: "home",
    gridRef: pageRef,
    grid: HOME_GRID,
    items: visible,
    registry,
    onStart: () => reportScale(Number(pageRef.current?.dataset.scale ?? "1")),
    onDrop: (widget, size, at) => {
      const next = addItem(visible, widget, size, HOME_GRID, at);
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

  // 非编辑态（尤其固定在桌面的小窗口）按实际组件边界紧贴居中放大，彻底消除空行列造成的四周浪费；
  // 进入编辑态再展开整张 21×13 网格以便把组件拖到任意边缘空格（docs/rules/06-ui.md §3）
  const bounds = useMemo(
    () => (chrome ? { left: 0, top: 0, ...PAGE } : contentBounds(visible, HOME_GRID)),
    [chrome, visible],
  );
  const margin = edit ? (chrome ? 20 : 18) : 10;

  useLayoutEffect(() => {
    const pane = paneRef.current;
    const page = pageRef.current;
    if (!pane || !page) return;
    const fit = () => {
      const { tx, ty, scale } = fitViewTransform({ width: pane.clientWidth, height: pane.clientHeight }, bounds, {
        margin,
        min: 0.2,
        max: 2,
      });
      page.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
      page.dataset.scale = scale.toFixed(3);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [bounds, margin]);

  return (
    <div
      className="relative h-full overflow-hidden bg-background text-foreground [background-image:var(--panel-glow)]"
      ref={paneRef}
    >
      {/* 整页按 44 的格子排好，左上角为缩放原点；位置和缩放都只写在 transform 上（上面的 fit），只动 transform */}
      <div
        className="absolute top-0 left-0 origin-top-left will-change-transform"
        ref={pageRef}
        style={{ width: PAGE.width, height: PAGE.height }}
      >
        <div
          className="grid h-full"
          style={{
            gridTemplateColumns: `repeat(${HOME_GRID.cols}, ${HOME_GRID.cell}px)`,
            gridTemplateRows: `repeat(${HOME_GRID.rows}, ${HOME_GRID.cell}px)`,
            gap: HOME_GRID.gap,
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
                        lifted: drag.dragging?.key === item.key,
                      }
                    : leaving
                      ? { onRemove: () => {}, onGrab: () => {}, lifted: false, leaving: true }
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
        {drop.incoming ? <DropFrame item={drop.incoming} grid={HOME_GRID} frameRef={drop.frameRef} /> : null}
        {drag.dragging ? (
          <DragLayer
            item={drag.dragging}
            registry={registry}
            grid={HOME_GRID}
            ghostRef={drag.ghostRef}
            frameRef={drag.frameRef}
          />
        ) : null}
      </div>
      {edit ? (
        // 编辑的入口：面板底下正中一个小胶囊（照用户给的控制中心「编辑控制」截图，2026-12-01）
        <Button
          variant={editing ? "default" : "secondary"}
          size="sm"
          className={cn(
            "absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full px-3.5 shadow-tile",
            !editing && "bg-card/80 text-muted-foreground backdrop-blur hover:text-foreground",
          )}
          onClick={() => edit.setEditing(!editing)}
        >
          {editing ? <Check /> : <SquarePen />}
          {t(editing ? "shell:home.done" : "shell:home.edit")}
        </Button>
      ) : null}
    </div>
  );
}
