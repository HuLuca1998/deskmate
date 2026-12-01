import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetAction, WidgetView } from "../registry.ts";
import { ICONS } from "./icons.ts";

type Of<S extends WidgetView["shape"]> = Extract<WidgetView, { shape: S }>;
type Act = (a: WidgetAction) => void;

const stop = (event: React.PointerEvent) => event.stopPropagation();

/**
 * 开关。1×1 是一整个圆（控制中心的样子），开着铺强调色；2×1 是圆加名字和状态。
 * 这一种不套卡片：圆本身就是这一格（widget-tile.tsx）。
 */
export function ToggleView({ view, size, act }: { view: Of<"toggle">; size: CellSize; act: Act }) {
  const Icon = ICONS[view.icon];
  const title = `${view.label} · ${view.note}`;
  const circle = (
    <span
      className={cn(
        "grid size-full place-items-center rounded-full transition-[background-color,color] duration-(--dur-1)",
        view.on ? "bg-primary text-primary-foreground" : "bg-card text-foreground shadow-tile",
      )}
    >
      <Icon className="size-[42%]" />
    </span>
  );
  if (size.w < 2) {
    return (
      <button
        type="button"
        className="size-full rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.94] transition-transform duration-(--dur-1)"
        title={title}
        aria-label={view.label}
        aria-pressed={view.on}
        onPointerDown={stop}
        onClick={() => act({ type: "toggle" })}
      >
        {circle}
      </button>
    );
  }
  return (
    <button
      type="button"
      className="flex size-full items-center gap-2 rounded-full bg-card pr-3 text-left shadow-tile outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] transition-transform duration-(--dur-1)"
      title={title}
      aria-label={view.label}
      aria-pressed={view.on}
      onPointerDown={stop}
      onClick={() => act({ type: "toggle" })}
    >
      <span className="aspect-square h-full p-1">{circle}</span>
      <span className="flex min-w-0 flex-col leading-tight">
        <b className="truncate text-xs font-semibold">{view.label}</b>
        <small className="truncate text-[11px] text-muted-foreground">{view.note}</small>
      </span>
    </button>
  );
}

/** 滑杆：图标加一条能拖的杆 */
export function SliderView({ view, act }: { view: Of<"slider">; act: Act }) {
  const Icon = ICONS[view.icon];
  return (
    <div className="flex h-full items-center gap-2.5" title={view.label}>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <Slider
        aria-label={view.label}
        min={0}
        max={100}
        step={1}
        value={[Math.round(view.value * 100)]}
        onPointerDown={stop}
        onValueChange={(v) => act({ type: "set", value: (Array.isArray(v) ? (v[0] ?? 0) : v) / 100 })}
      />
    </div>
  );
}

/** 一排入口：圆角方块的图标按钮，名字在悬停提示里 */
export function LauncherView({ view, act }: { view: Of<"launcher">; act: Act }) {
  return (
    <div className="flex h-full items-center justify-around">
      {view.items.map((item) => {
        const Icon = ICONS[item.icon];
        return (
          <Button
            key={item.id}
            variant="secondary"
            size="icon"
            className="rounded-[calc(var(--tile-radius)*0.5)]"
            title={item.label}
            aria-label={item.label}
            onPointerDown={stop}
            onClick={() => act({ type: "press", id: item.id })}
          >
            <Icon />
          </Button>
        );
      })}
    </div>
  );
}

/** 读数：图标、百分比、一条进度；高的那种再加一行说明 */
export function MeterView({ view, size }: { view: Of<"meter">; size: CellSize }) {
  const Icon = ICONS[view.icon];
  const percent = `${Math.round(view.value * 100)}%`;
  const bar = (
    <span className="h-1 overflow-hidden rounded-full bg-secondary">
      <i className="block h-full origin-left rounded-full bg-ok" style={{ transform: `scaleX(${view.value})` }} />
    </span>
  );
  if (size.h < 2) {
    return (
      <div className="flex h-full flex-col justify-center gap-1" title={`${view.label} · ${view.caption}`}>
        <span className="flex items-center gap-1.5">
          <Icon className="size-4 text-ok" />
          <b className="font-mono text-[13px] font-semibold tabular-nums">{percent}</b>
        </span>
        {bar}
      </div>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Icon className="size-4 text-ok" />
        {view.label}
      </span>
      <b className="mt-auto font-mono text-[26px] leading-none font-semibold tracking-[-0.03em] tabular-nums">
        {percent}
      </b>
      <small className="mt-1 mb-2 truncate text-[11px] text-muted-foreground">{view.caption}</small>
      {bar}
    </div>
  );
}
