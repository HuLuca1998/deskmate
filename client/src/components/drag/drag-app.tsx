import { useEffect, useRef, useState } from "react";
import type { DragState } from "../../../../server/src/contract/drag.ts";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { reportFrames } from "../../api/diag.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { dragBus } from "../../lib/drag-bus.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { useHomeWidgets } from "../../widgets/home-widgets.ts";
import { canGoOn } from "../../widgets/registry.ts";
import { WidgetTile } from "../../widgets/widget-tile.tsx";

const CELL = 44;
const GAP = 8;
const IGNORE_UI = { openSettings() {}, closeSettings() {}, resetDock() {} };

/** 影子现在该多大：首页上按首页的倍数，岛上和别处是原尺寸（product.md 第 52 条） */
const scaleFor = (s: DragState) => (s.over === "home" ? s.homeScale : 1);

/**
 * 影子层（server/src/windows/overlay-window.ts 的 "drag"）：跨窗口拖组件时，影子画在这里，
 * 出了组件库窗口也跟着鼠标。位置（translate）跟着立刻变；大小（scale）和透明度换的时候过渡一下，
 * 所以进出首页、岛时是「长大、缩小」，不是突然换尺寸。岛不收这个组件时影子变淡。
 * 这一层永远点击穿透，页面只管画。
 */
export function DragApp({ initial }: { initial: Settings }) {
  const { settings } = useSettings(initial);
  useLook(settings);
  useEvents(IGNORE_UI);
  const { registry } = useHomeWidgets();
  const [ghost, setGhost] = useState<{ widget: string; w: number; h: number } | undefined>(undefined);
  const moveRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef<HTMLDivElement>(null);
  const meter = useRef<FrameMeter | undefined>(undefined);
  /** 位置推过来的间隔：看影子跟得匀不匀（画面帧是另一回事，由 meter 量） */
  const arrivals = useRef<FrameMeter | undefined>(undefined);
  const pending = useRef<DragState | undefined>(undefined);

  useEffect(() => {
    let raf = 0;
    /** 一帧只画最新的那个位置 */
    const paint = () => {
      raf = 0;
      const s = pending.current;
      const move = moveRef.current;
      const size = sizeRef.current;
      if (!s || !move || !size) return;
      const width = s.w * CELL + (s.w - 1) * GAP;
      const height = s.h * CELL + (s.h - 1) * GAP;
      // 鼠标在影子正中：落点也按组件正中来对格子（首页、岛那边同样算）
      move.style.transform = `translate(${s.x - window.screenX - width / 2}px, ${s.y - window.screenY - height / 2}px)`;
      const spec = registry.get(s.widget);
      const refused = s.over === "island" && (!spec || !canGoOn(spec, "island", s));
      const leaving = s.phase === "end" || s.phase === "cancel";
      size.style.scale = String(scaleFor(s) * (leaving ? 0.9 : 1.04));
      size.style.opacity = leaving ? "0" : refused ? "0.42" : "1";
    };
    return dragBus.subscribe((s) => {
      pending.current = s;
      arrivals.current?.tick(performance.now());
      if (s.phase === "start") {
        setGhost({ widget: s.widget, w: s.w, h: s.h });
        const m = new FrameMeter("drag-ghost", performance.now());
        meter.current = m;
        arrivals.current = new FrameMeter("drag-updates", performance.now());
        // 画面帧一直量到松手：不管有没有新位置，每一帧都记
        const loop = (now: number) => {
          if (meter.current !== m) return;
          m.tick(now);
          requestAnimationFrame(loop);
        };
        requestAnimationFrame(loop);
      }
      if (s.phase === "end" || s.phase === "cancel") {
        if (meter.current) reportFrames(meter.current.finish());
        if (arrivals.current) reportFrames(arrivals.current.finish());
        meter.current = undefined;
        arrivals.current = undefined;
        // 淡出播完再拿掉（主进程 0.2 秒后藏这一层）
        setTimeout(() => {
          if (pending.current === s) setGhost(undefined);
        }, 180);
      }
      if (!raf) raf = requestAnimationFrame(paint);
    });
  }, [registry]);

  const spec = ghost ? registry.get(ghost.widget) : undefined;
  if (!ghost || !spec) return null;
  const width = ghost.w * CELL + (ghost.w - 1) * GAP;
  const height = ghost.h * CELL + (ghost.h - 1) * GAP;
  return (
    <div ref={moveRef} className="pointer-events-none fixed top-0 left-0" style={{ width, height }}>
      <div
        ref={sizeRef}
        className="grid size-full origin-center drop-shadow-[0_20px_34px_var(--lift-shadow)] transition-[scale,opacity] duration-(--dur-2) ease-pop motion-reduce:transition-none"
        style={{
          gridTemplateColumns: `repeat(${ghost.w}, ${CELL}px)`,
          gridTemplateRows: `repeat(${ghost.h}, ${CELL}px)`,
          gap: GAP,
        }}
      >
        <WidgetTile
          spec={spec}
          item={{ key: "ghost", widget: spec.id, x: 0, y: 0, w: ghost.w, h: ghost.h }}
          order={0}
          preview
        />
      </div>
    </div>
  );
}
