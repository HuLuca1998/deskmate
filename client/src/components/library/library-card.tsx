import { PanelTop } from "lucide-react";
import type { CSSProperties } from "react";
import { useT } from "../../i18n/use-t.ts";
import type { CellSize } from "../../panels/home/grid.ts";
import { canGoOn, type WidgetSpec } from "../../widgets/registry.ts";
import { WidgetTile } from "../../widgets/widget-tile.tsx";
import { Tip } from "../tooltip.tsx";

const CELL = 44;
const GAP = 8;
/** 小样框的大小：组件按真尺寸画好再整体缩进来，缩放只在外层 transform（docs/rules/06-ui.md §3） */
const BOX = { width: 128, height: 88 };

/**
 * 组件库里的一张卡片：活的小样（时钟会走、开关会亮），名字、占几格；也能放到灵动岛的带一个小岛的标记。
 * 小样不接收鼠标：点卡片是「放到首页」。
 */
export function LibraryCard({
  spec,
  size,
  onPick,
  onGrab,
}: {
  spec: WidgetSpec;
  size: CellSize;
  onPick(): void;
  /** 按下：可能是要拖出去（use-library-drag.ts） */
  onGrab(event: React.PointerEvent<HTMLElement>): void;
}) {
  const { t } = useT();
  const width = size.w * CELL + (size.w - 1) * GAP;
  const height = size.h * CELL + (size.h - 1) * GAP;
  const scale = Math.min(1, BOX.width / width, BOX.height / height);
  const name = t(spec.name);
  const island = canGoOn(spec, "island", size);
  const stage: CSSProperties = {
    width,
    height,
    gridTemplateColumns: `repeat(${size.w}, ${CELL}px)`,
    gridTemplateRows: `repeat(${size.h}, ${CELL}px)`,
    gap: GAP,
    transform: `scale(${scale})`,
  };
  return (
    <Tip label={t(island ? "shell:library.pickIsland" : "shell:library.pick")} side="bottom">
      <button
        type="button"
        data-widget={spec.id}
        data-size={`${size.w}x${size.h}`}
        className="dm-press group flex w-[148px] cursor-grab touch-none flex-col gap-1.5 rounded-xl p-1.5 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[dragging]:opacity-40"
        aria-label={`${name} ${size.w}×${size.h}`}
        onPointerDown={onGrab}
        onClick={onPick}
      >
        <span className="grid h-[104px] w-full place-items-center rounded-lg bg-muted/60 [background-image:var(--panel-glow)]">
          <span className="pointer-events-none block" style={{ width: width * scale, height: height * scale }}>
            <span className="grid origin-top-left" style={stage}>
              <WidgetTile
                spec={spec}
                item={{ key: "preview", widget: spec.id, x: 0, y: 0, ...size }}
                order={0}
                preview
              />
            </span>
          </span>
        </span>
        <span className="flex items-center gap-1 px-0.5 text-xs">
          <b className="truncate font-medium">{name}</b>
          <small className="shrink-0 font-mono text-caption text-muted-foreground">
            {size.w}×{size.h}
          </small>
          {island ? <PanelTop className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden /> : null}
        </span>
      </button>
    </Tip>
  );
}
