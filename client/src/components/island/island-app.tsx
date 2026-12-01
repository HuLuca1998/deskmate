import { useQuery } from "@tanstack/react-query";
import { AppWindow } from "lucide-react";
import { type CSSProperties, useEffect, useMemo, useRef } from "react";
import { ISLAND_CELL, type IslandLayout, restRadius, span } from "../../../../server/src/contract/island.ts";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { reportFrames } from "../../api/diag.ts";
import { getIslandLayout, toggleClient } from "../../api/island.ts";
import { useAction } from "../../hooks/use-action.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { usePlacements } from "../../hooks/use-placements.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { useT } from "../../i18n/use-t.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { qk } from "../../lib/query-keys.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { placeItems } from "../../panels/home/grid.ts";
import { ISLAND_LAYOUT, useIslandWidgets } from "../../widgets/island-widgets.ts";
import { WidgetTile } from "../../widgets/widget-tile.tsx";
import { IslandHead } from "./island-head.tsx";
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
  const registry = useIslandWidgets();
  const { items: layoutItems } = usePlacements("island", ISLAND_LAYOUT);
  const island = settings.island;
  const open = useIslandHover(layout, island.expanded);
  useMeasure(open);
  const toggle = useAction(toggleClient);
  const { cols, rows } = layout;
  const items = useMemo(
    () => placeItems(layoutItems, registry.sizesOf, { cols, rows, cell: ISLAND_CELL.cell, gap: ISLAND_CELL.gap }),
    [registry, cols, rows, layoutItems],
  );
  const { rest, panel } = layout;
  const h = rest.height;
  const rb = restRadius(h);
  const top = h + ISLAND_CELL.gap;
  // 岛上组件的底色按不透明度调淡（product.md 第 24 条）；文字不跟着淡
  const style = {
    "--island-card": `color-mix(in srgb, var(--card) ${Math.round(island.opacity * 100)}%, transparent)`,
  } as CSSProperties;
  const fade = (delay: number): CSSProperties => ({
    opacity: open ? 1 : 0,
    transform: open ? "none" : "translateY(-8px) scale(0.96)",
    transition: open
      ? `opacity 0.24s var(--ease-out-soft) ${delay}ms, transform 0.34s var(--ease-pop) ${delay}ms`
      : "opacity 0.14s ease-out, transform 0.2s var(--ease-out-soft)",
  });
  return (
    <div className="fixed inset-0 text-foreground" data-open={open ? "" : undefined} style={style}>
      {island.background === "panel" ? (
        <div
          aria-hidden
          className="absolute rounded-b-tile bg-background motion-reduce:transition-none"
          style={{
            left: panel.x,
            top: h - rb,
            width: panel.width,
            height: panel.height - h + rb,
            transformOrigin: "50% 0",
            ...fade(0),
            opacity: open ? island.opacity : 0,
          }}
        />
      ) : null}
      <IslandHead layout={layout} open={open} />
      <button
        type="button"
        className="absolute grid size-7 place-items-center rounded-full text-notch-foreground outline-none hover:bg-white/15 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
        style={{
          left: panel.x + panel.width - rb - 28,
          top: Math.max(0, (h - 28) / 2),
          pointerEvents: open ? "auto" : "none",
          ...fade(60),
        }}
        title={t("shell:island.toggleClient")}
        aria-label={t("shell:island.toggleClient")}
        onClick={() => void toggle.run()}
      >
        <AppWindow className="size-4" />
      </button>
      <div
        className="absolute grid [--card:var(--island-card)]"
        style={{
          left: panel.x + ISLAND_CELL.pad,
          top,
          width: span(layout.cols),
          height: span(layout.rows),
          gridTemplateColumns: `repeat(${layout.cols}, ${ISLAND_CELL.cell}px)`,
          gridTemplateRows: `repeat(${layout.rows}, ${ISLAND_CELL.cell}px)`,
          gap: ISLAND_CELL.gap,
          pointerEvents: open ? "auto" : "none",
        }}
      >
        {items.map((item, index) => {
          const spec = registry.get(item.widget);
          if (!spec) return null;
          return (
            <div
              key={item.key}
              className="grid motion-reduce:transition-none"
              style={{
                gridColumn: `${item.x + 1} / span ${item.w}`,
                gridRow: `${item.y + 1} / span ${item.h}`,
                // 里面那一格按自己占的格数排，摆在这一小块的左上角
                gridTemplateColumns: `repeat(${item.w}, ${ISLAND_CELL.cell}px)`,
                gridTemplateRows: `repeat(${item.h}, ${ISLAND_CELL.cell}px)`,
                gap: ISLAND_CELL.gap,
                ...fade(40 + index * STAGGER_MS),
              }}
            >
              <WidgetTile spec={spec} item={{ ...item, x: 0, y: 0 }} order={index} />
            </div>
          );
        })}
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
