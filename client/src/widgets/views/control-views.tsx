import { useRef } from "react";
import { cn } from "@/lib/utils";
import { Tip } from "../../components/tooltip.tsx";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetAction, WidgetView } from "../registry.ts";
import { ICONS } from "./icons.ts";

type Of<S extends WidgetView["shape"]> = Extract<WidgetView, { shape: S }>;
type Act = (a: WidgetAction) => void;

const stop = (event: React.PointerEvent) => event.stopPropagation();
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * 开关（参照 Apple 控制中心液态玻璃，docs/rules/06-ui.md §3.1）：
 * 1×1 为正圆按钮，带通透玻璃高光边；开启铺强调色带柔光，关闭为液态玻璃卡片面；
 * 2×1 为满圆角真胶囊，左侧同心正圆图标徽标、右侧紧凑两行标题/状态，开启叠轻强调色底晕。
 */
export function ToggleView({ view, size, act }: { view: Of<"toggle">; size: CellSize; act: Act }) {
  const Icon = ICONS[view.icon];
  const title = `${view.label} · ${view.note}`;
  if (size.w < 2) {
    return (
      <Tip label={title}>
        <button
          type="button"
          className={cn(
            "dm-press-icon grid size-full place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
            view.on
              ? "bg-primary text-primary-foreground shadow-[inset_0_1px_0_color-mix(in_srgb,var(--primary-foreground)_32%,transparent),0_6px_18px_color-mix(in_srgb,var(--primary)_40%,transparent)]"
              : "text-foreground shadow-tile [background:var(--tile-surface)] hover:bg-accent/55",
          )}
          aria-label={view.label}
          aria-pressed={view.on}
          onPointerDown={stop}
          onClick={() => act({ type: "toggle" })}
        >
          <Icon className="size-[45%]" strokeWidth={2.1} />
        </button>
      </Tip>
    );
  }
  return (
    <Tip label={title}>
      <button
        type="button"
        className={cn(
          "dm-press flex size-full items-center gap-2 rounded-(--tile-pill-radius) p-1.5 pr-3 text-left shadow-tile outline-none focus-visible:ring-2 focus-visible:ring-ring",
          view.on
            ? "[background:linear-gradient(180deg,color-mix(in_srgb,var(--primary)_18%,var(--card)),color-mix(in_srgb,var(--primary)_11%,var(--card)))]"
            : "[background:var(--tile-surface)] hover:bg-accent/40",
        )}
        aria-label={view.label}
        aria-pressed={view.on}
        onPointerDown={stop}
        onClick={() => act({ type: "toggle" })}
      >
        <span
          className={cn(
            "grid aspect-square h-full shrink-0 place-items-center rounded-full transition-[background-color,color] duration-(--dur-1)",
            view.on
              ? "bg-primary text-primary-foreground shadow-[0_2px_8px_color-mix(in_srgb,var(--primary)_35%,transparent)]"
              : "bg-secondary text-foreground shadow-[inset_0_0_0_1px_var(--border)]",
          )}
        >
          <Icon className="size-[46%]" strokeWidth={2.1} />
        </span>
        <span className="flex min-w-0 flex-col leading-tight">
          <b className="truncate text-xs font-semibold text-foreground">{view.label}</b>
          <small className="truncate text-2xs text-muted-foreground">{view.note}</small>
        </span>
      </button>
    </Tip>
  );
}

/**
 * Apple 控制中心式液态玻璃胶囊滑杆（docs/rules/06-ui.md §3.1）：
 * h === 1 通体即胶囊轨道（不套外层方框），零留白浪费；
 * h >= 2 对齐 macOS 控制台「显示器 / 声音」卡片（上方标题与百分比，下方饱满胶囊轨道）。
 * 填充条纯用 transform: scaleX() 驱动，支持点击、指针捕获拖拽与键盘微调。
 */
export function SliderView({ view, size, act }: { view: Of<"slider">; size: CellSize; act: Act }) {
  const Icon = ICONS[view.icon];
  const trackRef = useRef<HTMLDivElement>(null);
  const pct = Math.round(clamp01(view.value) * 100);
  const singleRow = size.h < 2;

  const updateFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    act({ type: "set", value: Math.round(clamp01((clientX - rect.left) / rect.width) * 100) / 100 });
  };

  const track = (
    <Tip label={`${view.label} · ${pct}%`}>
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={view.label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        className={cn(
          "relative flex w-full cursor-pointer items-center overflow-hidden rounded-(--tile-pill-radius) outline-none select-none touch-none focus-visible:ring-2 focus-visible:ring-ring",
          singleRow
            ? "h-full shadow-tile [background:var(--tile-surface)]"
            : "h-7 bg-secondary shadow-[inset_0_0_0_1px_var(--border)]",
        )}
        onPointerDown={(e) => {
          e.stopPropagation();
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons === 0) return;
          e.stopPropagation();
          updateFromClientX(e.clientX);
        }}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.1 : 0.05;
          if (e.key === "ArrowRight" || e.key === "ArrowUp") {
            e.preventDefault();
            act({ type: "set", value: clamp01(view.value + step) });
          } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
            e.preventDefault();
            act({ type: "set", value: clamp01(view.value - step) });
          } else if (e.key === "Home") {
            e.preventDefault();
            act({ type: "set", value: 0 });
          } else if (e.key === "End") {
            e.preventDefault();
            act({ type: "set", value: 1 });
          }
        }}
      >
        {/* 填充条：纯 scaleX 合成层，不触发布局（08-motion §1） */}
        <i
          aria-hidden
          className="pointer-events-none absolute inset-0 origin-left bg-primary"
          style={{ transform: `scaleX(${clamp01(view.value)})` }}
        />
        {/* 顶缘玻璃微高光，让胶囊填充更有液态立体感（只用主题变量，07-color §2） */}
        <i
          aria-hidden
          className="pointer-events-none absolute inset-0 rounded-[inherit] shadow-[inset_0_1px_0_color-mix(in_srgb,var(--primary-foreground)_22%,transparent)]"
        />
        <Icon
          aria-hidden
          className={cn(
            "pointer-events-none relative z-10 shrink-0 transition-colors duration-(--dur-1)",
            singleRow ? (size.w <= 2 ? "ml-2.5 size-3.5" : "ml-3.5 size-4") : "ml-2.5 size-3.5",
            pct >= 14 ? "text-primary-foreground" : "text-muted-foreground",
          )}
          strokeWidth={2.2}
        />
        {singleRow ? (
          <span
            className={cn(
              "pointer-events-none relative z-10 ml-auto font-mono font-semibold tabular-nums transition-colors duration-(--dur-1)",
              size.w <= 2 ? "mr-2.5 text-2xs" : "mr-3.5 text-caption",
              pct >= 84 ? "text-primary-foreground" : "text-muted-foreground",
            )}
          >
            {pct}%
          </span>
        ) : null}
      </div>
    </Tip>
  );

  if (singleRow) return track;
  return (
    <div className="flex h-full flex-col justify-between gap-2 px-0.5">
      <div className="flex items-center justify-between gap-2">
        <b className="truncate text-body font-semibold text-foreground">{view.label}</b>
        <span className="font-mono text-xs font-medium text-muted-foreground tabular-nums">{pct}%</span>
      </div>
      {track}
    </div>
  );
}

/** 一排入口：单行真胶囊一字排开，2×2 切换为 Apple 控制中心四宫格正圆按钮 */
export function LauncherView({ view, size, act }: { view: Of<"launcher">; size: CellSize; act: Act }) {
  const grid = size.h >= 2;
  return (
    <div
      className={
        grid ? "grid h-full grid-cols-2 place-items-center gap-1" : "flex h-full items-center justify-around gap-1"
      }
    >
      {view.items.map((item) => {
        const Icon = ICONS[item.icon];
        return (
          <Tip key={item.id} label={item.label}>
            <button
              type="button"
              className="dm-press-icon grid size-8 place-items-center rounded-full bg-secondary/85 text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none hover:-translate-y-0.5 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring active:translate-y-0 [&_svg]:size-4"
              aria-label={item.label}
              onPointerDown={stop}
              onClick={() => act({ type: "press", id: item.id })}
            >
              <Icon strokeWidth={2} />
            </button>
          </Tip>
        );
      })}
    </div>
  );
}

/** 读数（电池等）：按阈值自适应语义色（ok / warn / destructive），1×1 正圆 / 2×1 胶囊 / 2×2 大卡三档适配 */
export function MeterView({ view, size }: { view: Of<"meter">; size: CellSize }) {
  const Icon = ICONS[view.icon];
  const value = clamp01(view.value);
  const percent = `${Math.round(value * 100)}%`;
  const tone =
    value <= 0.2
      ? { text: "text-destructive", bar: "bg-destructive", tint: "bg-destructive/15" }
      : value <= 0.35
        ? { text: "text-warn", bar: "bg-warn", tint: "bg-warn/15" }
        : { text: "text-ok", bar: "bg-ok", tint: "bg-ok/15" };

  if (size.w === 1 && size.h === 1) {
    return (
      <Tip label={`${view.label} · ${percent} · ${view.caption}`}>
        <div className="flex h-full flex-col items-center justify-center gap-0.5">
          <Icon className={`size-3.5 ${tone.text}`} strokeWidth={2.2} />
          <b className="font-mono text-2xs leading-none font-semibold tabular-nums">{percent}</b>
        </div>
      </Tip>
    );
  }

  const bar = (
    <span className="h-1.5 shrink-0 overflow-hidden rounded-full bg-secondary shadow-[inset_0_0_0_1px_var(--border)]">
      <i className={`block h-full origin-left rounded-full ${tone.bar}`} style={{ transform: `scaleX(${value})` }} />
    </span>
  );

  if (size.h < 2) {
    return (
      <Tip label={`${view.label} · ${view.caption}`}>
        <div className="flex h-full flex-col justify-center gap-1 px-1">
          <span className="flex items-center justify-between gap-1.5">
            <Icon className={`size-3.5 ${tone.text}`} strokeWidth={2.2} />
            <b className="font-mono text-body font-semibold tabular-nums">{percent}</b>
          </span>
          {bar}
        </div>
      </Tip>
    );
  }
  return (
    <div className="flex h-full flex-col justify-between px-0.5">
      <span className="flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
        <span className={`grid size-5 shrink-0 place-items-center rounded-full ${tone.tint} ${tone.text}`}>
          <Icon className="size-3" strokeWidth={2.2} />
        </span>
        <span className="truncate">{view.label}</span>
      </span>
      <div className="flex flex-col">
        <b className="font-mono text-2xl leading-none font-semibold tracking-[-0.03em] tabular-nums">{percent}</b>
        <small className="mt-0.5 truncate text-2xs leading-tight text-muted-foreground">{view.caption}</small>
      </div>
      {bar}
    </div>
  );
}
