import { useQuery } from "@tanstack/react-query";
import { AppWindow, Check, FolderLock, Pencil, Plus } from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useRef } from "react";
import { ISLAND_CELL, type IslandLayout, restRadius, span } from "../../../../server/src/contract/island.ts";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { reportFrames } from "../../api/diag.ts";
import { getIslandLayout, openClient, toggleClient } from "../../api/island.ts";
import { useAction } from "../../hooks/use-action.ts";
import { useEditing } from "../../hooks/use-editing.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { usePlacements } from "../../hooks/use-placements.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { useWorkspaceGrants } from "../../hooks/use-workspace-grants.ts";
import { useT } from "../../i18n/use-t.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { qk } from "../../lib/query-keys.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import {
  addItem,
  emptyCells,
  moveItem,
  nextResizeSize,
  pickResizeSize,
  removeItem,
  resizeItem,
} from "../../panels/home/edit-grid.ts";
import { DragLayer, DropFrame, Slots } from "../../panels/home/edit-layer.tsx";
import { type HomeItem, placeItems, placeMissing } from "../../panels/home/grid.ts";
import { useExternalDrop } from "../../panels/home/use-external-drop.ts";
import { useTileDrag } from "../../panels/home/use-tile-drag.ts";
import { usePluginWidgets } from "../../plugins/use-plugin-widgets.ts";
import { ISLAND_LAYOUT, useIslandWidgets } from "../../widgets/island-widgets.ts";
import { MissingTile } from "../../widgets/missing-tile.tsx";
import { WidgetTile } from "../../widgets/widget-tile.tsx";
import { Tip } from "../tooltip.tsx";
import { IslandHead } from "./island-head.tsx";
import { IslandPet } from "./pet/island-pet.tsx";
import { useIslandHover } from "./use-island-hover.ts";

/** 叫界面做事的推送（打开设置之类）归客户端窗口管，岛不接 */
const IGNORE_UI = { openSettings() {}, closeSettings() {}, resetDock() {} };

/** 展开后组件一块接一块地浮出来，每块晚这么久 */
const STAGGER_MS = 22;

/** 展开、收起时量帧：动画播完再交（docs/rules/08-motion.md §2） */
function useMeasure(open: boolean): void {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (reducedMotion()) return;
    const start = performance.now();
    const meter = new FrameMeter(open ? "island-open" : "island-close", start);
    let raf = 0;
    const loop = (now: number) => {
      meter.tick(now);
      if (now - start < 420) raf = requestAnimationFrame(loop);
      else reportFrames(meter.finish());
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [open]);
}

function Island({ layout, settings }: { layout: IslandLayout; settings: Settings }) {
  const { t } = useT();
  const registry = useIslandWidgets(usePluginWidgets("island"));
  const { items: layoutItems, save: savePlacements } = usePlacements("island", ISLAND_LAYOUT);
  const island = settings.island;
  // 编辑时岛一直展开（主进程也让它一直接收点击）：减号能点、组件库能拖过来（product.md 第 49 条）
  const { editing, setEditing } = useEditing();
  const open = useIslandHover(layout, island.expanded || editing, island.background === "panel");
  const gridRef = useRef<HTMLDivElement>(null);
  useMeasure(open);
  const toggle = useAction(toggleClient);
  const showClient = useAction(openClient);
  const { pending: pendingGrants } = useWorkspaceGrants();
  const pendingCount = pendingGrants.length;
  const { cols, rows } = layout;
  const grid = useMemo(() => ({ cols, rows, cell: ISLAND_CELL.cell, gap: ISLAND_CELL.gap }), [cols, rows]);
  const items = useMemo(() => placeItems(layoutItems, registry.sizesOf, grid), [registry, grid, layoutItems]);
  // 认不出的组件（插件停用了）画成「已停用」的淡格子，也占着格子；改摆法时一起算
  const missing = useMemo(() => placeMissing(layoutItems, items, grid), [layoutItems, items, grid]);
  const visible = useMemo(() => [...items, ...missing], [items, missing]);
  /** 改完的可见项 + 认不出的、格子放不下的原样留着（格子调大了还回来） */
  const save = (next: readonly HomeItem[]) => {
    const hidden = layoutItems.filter((raw) => !visible.some((i) => i.key === raw.key));
    savePlacements([...next, ...hidden]);
  };
  const drag = useTileDrag({
    pageRef: gridRef,
    grid,
    items: visible,
    onMove: (key, to) => save(moveItem(visible, key, to)),
  });
  const drop = useExternalDrop({
    place: "island",
    gridRef,
    grid,
    items: visible,
    registry,
    onDrop: (widget, size, at) => {
      const next = addItem(visible, widget, size, grid, at);
      if (!next) return undefined;
      save(next);
      return next.at(-1)?.key;
    },
  });
  const slots = useMemo(() => (editing ? emptyCells(visible, grid) : []), [editing, visible, grid]);
  const { rest, panel, pinnedPanel } = layout;
  const pinnedRows = Math.min(island.pinnedRows, layout.rows);
  const hasPinned = pinnedRows > 0;
  const h = rest.height;
  const rb = restRadius(h);
  const top = h + ISLAND_CELL.gap;
  // 岛上组件的底色按不透明度调淡（product.md 第 24 条）；文字不跟着淡
  const style = {
    "--island-card": `color-mix(in srgb, var(--card) ${Math.round(island.opacity * 100)}%, transparent)`,
  } as CSSProperties;
  // 过渡写在行内（每块的先后不一样），Tailwind 的 motion-reduce 类压不过行内：减少动态效果时这里直接给 none
  const still = reducedMotion();
  const fade = (delay: number, show = open): CSSProperties => ({
    opacity: show ? 1 : 0,
    transform: show || still ? "none" : "translateY(-8px) scale(0.96)",
    transition: still
      ? "none"
      : show
        ? `opacity var(--dur-2) var(--ease-out-soft) ${delay}ms, transform var(--dur-4) var(--ease-pop) ${delay}ms, scale calc(var(--dur-1) * 0.6) var(--ease-out-soft)`
        : "opacity calc(var(--dur-2) * 0.6) ease-in, transform calc(var(--dur-3) * 0.6) ease-in",
  });
  const fullBgH = panel.height - h + rb;
  const pinnedBgScale = pinnedPanel ? Math.min(1, Math.max(0, (pinnedPanel.height - h + rb) / fullBgH)) : 0;
  return (
    <div className="fixed inset-0 text-foreground" data-open={open ? "" : undefined} style={style}>
      {island.background === "panel" ? (
        <div
          aria-hidden
          className="absolute rounded-b-tile bg-background"
          style={{
            left: panel.x,
            top: h - rb,
            width: panel.width,
            height: fullBgH,
            transformOrigin: "50% 0",
            opacity: open || hasPinned ? island.opacity : 0,
            transform: open || still ? "none" : hasPinned ? `scaleY(${pinnedBgScale})` : "translateY(-8px) scale(0.96)",
            transition: still
              ? "none"
              : "opacity var(--dur-2) var(--ease-out-soft), transform var(--dur-4) var(--ease-pop)",
          }}
        />
      ) : null}
      <IslandHead layout={layout} open={open} />
      {island.pet ? <IslandPet layout={layout} open={open} skin={island.petSkin} /> : null}
      {/* 客户端收起时如有待答的工作区授权请求，在收起态右翼亮起柔和呼吸灯（不写字，遵守 product.md 第 55 条） */}
      {pendingCount > 0 && !open ? (
        <span
          aria-hidden
          data-island-grant-dot=""
          className="pointer-events-none absolute size-2 animate-breathe rounded-full bg-warn"
          style={{
            left: rest.x + rest.width - rb - 10,
            top: Math.max(0, (h - 8) / 2),
          }}
        />
      ) : null}
      {/* 顶栏左侧编辑按钮（与右侧打开客户端对称，product.md 第 74 条）：一键进出编辑并呼出组件库 */}
      {pendingCount > 0 ? (
        <Tip label={t("shell:island.pendingGrants", { count: pendingCount })} side="bottom" disabled={!open}>
          <button
            type="button"
            data-island-grant-btn=""
            className="dm-press-icon absolute grid size-7 place-items-center rounded-full bg-warn/20 text-warn outline-none hover:bg-warn/30 focus-visible:ring-2 focus-visible:ring-ring"
            style={{
              left: panel.x + panel.width - rb - 60,
              top: Math.max(0, (h - 28) / 2),
              pointerEvents: open ? "auto" : "none",
              ...fade(60),
            }}
            aria-label={t("shell:island.pendingGrants", { count: pendingCount })}
            onClick={() => void showClient.run()}
          >
            <FolderLock className="size-3.5" aria-hidden />
            <span className="absolute -top-0.5 -right-0.5 grid min-w-3.5 place-items-center rounded-full bg-warn px-0.5 font-mono text-2xs leading-[14px] font-bold text-background tabular-nums">
              {pendingCount}
            </span>
          </button>
        </Tip>
      ) : null}
      <Tip label={t(editing ? "shell:island.doneEdit" : "shell:island.edit")} side="bottom" disabled={!open}>
        <button
          type="button"
          className="dm-press-icon absolute grid size-7 place-items-center rounded-full text-notch-foreground outline-none hover:bg-notch-foreground/15 focus-visible:ring-2 focus-visible:ring-ring"
          style={{
            left: panel.x + rb,
            top: Math.max(0, (h - 28) / 2),
            pointerEvents: open ? "auto" : "none",
            ...fade(60),
          }}
          aria-label={t(editing ? "shell:island.doneEdit" : "shell:island.edit")}
          aria-pressed={editing}
          onClick={() => setEditing(!editing)}
        >
          {editing ? <Check className="size-4 text-primary" /> : <Pencil className="size-3.5" />}
        </button>
      </Tip>
      <Tip label={t("shell:island.toggleClient")} side="bottom" disabled={!open}>
        <button
          type="button"
          className="dm-press-icon absolute grid size-7 place-items-center rounded-full text-notch-foreground outline-none hover:bg-notch-foreground/15 focus-visible:ring-2 focus-visible:ring-ring"
          style={{
            left: panel.x + panel.width - rb - 28,
            top: Math.max(0, (h - 28) / 2),
            pointerEvents: open ? "auto" : "none",
            ...fade(60),
          }}
          aria-label={t("shell:island.toggleClient")}
          onClick={() => void toggle.run()}
        >
          <AppWindow className="size-4" />
        </button>
      </Tip>
      <div
        ref={gridRef}
        data-scale="1"
        className="absolute grid [--card:var(--island-card)]"
        style={{
          left: panel.x + ISLAND_CELL.pad,
          top,
          width: span(layout.cols),
          height: span(layout.rows),
          gridTemplateColumns: `repeat(${layout.cols}, ${ISLAND_CELL.cell}px)`,
          gridTemplateRows: `repeat(${layout.rows}, ${ISLAND_CELL.cell}px)`,
          gap: ISLAND_CELL.gap,
          pointerEvents: open || hasPinned ? "auto" : "none",
        }}
      >
        {editing ? <Slots cells={slots} /> : null}
        {!editing && visible.length === 0 ? (
          <div
            className="col-span-full row-span-full flex items-center justify-center"
            style={{ pointerEvents: open ? "auto" : "none", ...fade(40, open) }}
          >
            <Tip label={t("shell:island.edit")} side="bottom" disabled={!open}>
              <button
                type="button"
                data-island-empty=""
                className="dm-press flex items-center gap-1.5 rounded-full border border-dashed border-foreground/20 px-3 py-1.5 text-xs text-muted-foreground [background:var(--tile-surface)] outline-none hover:border-foreground/35 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={t("shell:island.edit")}
                onClick={() => setEditing(true)}
              >
                <Plus className="size-3.5" aria-hidden />
                <span>{t("shell:island.empty")}</span>
              </button>
            </Tip>
          </div>
        ) : null}
        {items.map((item, index) => {
          const spec = registry.get(item.widget);
          if (!spec) return null;
          const islandSizes = spec.sizes.filter((s) => s.w <= grid.cols && s.h <= grid.rows);
          // 完整落在顶部常驻行内的组件始终显示、不随收起隐藏（product.md 第 72 条）
          const pinned = hasPinned && item.y + item.h <= pinnedRows;
          const show = open || pinned;
          return (
            <div
              key={item.key}
              className="grid"
              style={{
                gridColumn: `${item.x + 1} / span ${item.w}`,
                gridRow: `${item.y + 1} / span ${item.h}`,
                // 里面那一格按自己占的格数排，摆在这一小块的左上角
                gridTemplateColumns: `repeat(${item.w}, ${ISLAND_CELL.cell}px)`,
                gridTemplateRows: `repeat(${item.h}, ${ISLAND_CELL.cell}px)`,
                gap: ISLAND_CELL.gap,
                pointerEvents: show ? "auto" : "none",
                ...(pinned ? { opacity: 1, transform: "none" } : fade(40 + index * STAGGER_MS, show)),
              }}
            >
              <WidgetTile
                spec={spec}
                item={{ ...item, x: 0, y: 0 }}
                order={index}
                edit={
                  editing
                    ? {
                        onRemove: () => save(removeItem(visible, item.key)),
                        onGrab: (event) => drag.grab(event, item),
                        resizable: islandSizes.length > 1,
                        onResize: (targetW, targetH) => {
                          const rect = pickResizeSize(visible, item, islandSizes, targetW, targetH, grid);
                          if (
                            !rect ||
                            (rect.x === item.x && rect.y === item.y && rect.w === item.w && rect.h === item.h)
                          )
                            return;
                          save(resizeItem(visible, item.key, rect));
                        },
                        onCycleSize: () => {
                          const rect = nextResizeSize(visible, item, islandSizes, grid);
                          if (rect) save(resizeItem(visible, item.key, rect));
                        },
                        lifted: drag.dragging?.key === item.key,
                      }
                    : undefined
                }
              />
            </div>
          );
        })}
        {missing.map((item, index) => {
          const pinned = hasPinned && item.y + item.h <= pinnedRows;
          const show = open || pinned;
          return (
            <div
              key={item.key}
              className="grid"
              style={{
                gridColumn: `${item.x + 1} / span ${item.w}`,
                gridRow: `${item.y + 1} / span ${item.h}`,
                gridTemplateColumns: `repeat(${item.w}, ${ISLAND_CELL.cell}px)`,
                gridTemplateRows: `repeat(${item.h}, ${ISLAND_CELL.cell}px)`,
                gap: ISLAND_CELL.gap,
                pointerEvents: show ? "auto" : "none",
                ...(pinned ? { opacity: 1, transform: "none" } : fade(40 + (items.length + index) * STAGGER_MS, show)),
              }}
            >
              <MissingTile
                item={{ ...item, x: 0, y: 0 }}
                onRemove={editing ? () => save(removeItem(visible, item.key)) : undefined}
              />
            </div>
          );
        })}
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
    </div>
  );
}

/**
 * 灵动岛的页面（product.md 第 20、22、24、27、28、55 条）：收起时是接着刘海的一条黑的，
 * 鼠标移上去（或设了固定展开）横着拉开，下面的组件一块接一块浮出来；右上角的按钮打开客户端，点岛本身不打开。
 * 收起时不显示任何名字，留给以后的宠物（第 55 条）。
 */
export function IslandApp({ initial }: { initial: Settings }) {
  const { settings } = useSettings(initial);
  useLook(settings);
  useEvents(IGNORE_UI);
  const { data: layout } = useQuery({
    queryKey: qk.island,
    queryFn: getIslandLayout,
    staleTime: Number.POSITIVE_INFINITY,
  });
  if (!layout) return null;
  return <Island layout={layout} settings={settings} />;
}
