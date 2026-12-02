import { cn } from "@/lib/utils";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetView } from "../registry.ts";

type MetricsViewData = Extract<WidgetView, { shape: "metrics" }>;
type MetricItem = MetricsViewData["items"][number];
type Tone = NonNullable<MetricItem["tone"]>;

const TONE_TEXT: Record<Tone, string> = {
  accent: "text-primary",
  ok: "text-ok",
  warn: "text-warn",
  danger: "text-destructive",
  muted: "text-muted-foreground",
};

const TONE_BG: Record<Tone, string> = {
  accent: "bg-primary",
  ok: "bg-ok",
  warn: "bg-warn",
  danger: "bg-destructive",
  muted: "bg-muted-foreground",
};

const TONE_STROKE: Record<Tone, string> = {
  accent: "stroke-primary",
  ok: "stroke-ok",
  warn: "stroke-warn",
  danger: "stroke-destructive",
  muted: "stroke-muted-foreground",
};

function Ring({
  ratio,
  tone = "accent",
  size,
  stroke = 3,
  children,
}: {
  ratio?: number;
  tone?: Tone;
  size: number;
  stroke?: number;
  children?: React.ReactNode;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = ratio === undefined ? 0 : Math.max(0, Math.min(1, ratio));
  return (
    <div className="relative flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-secondary" />
        {ratio !== undefined ? (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={c}
            strokeDashoffset={c * (1 - pct)}
            className={TONE_STROKE[tone]}
          />
        ) : null}
      </svg>
      {children ? <div className="absolute inset-0 flex flex-col items-center justify-center">{children}</div> : null}
    </div>
  );
}

/** 迷你实时趋势柱图：只用 scaleY，零布局重排（docs/rules/08-motion.md §1） */
function SparkBars({
  spark,
  tone = "accent",
  height = 18,
}: {
  spark: readonly number[];
  tone?: Tone;
  height?: number;
}) {
  if (spark.length === 0) return null;
  const slots = Array.from({ length: spark.length }, (_, n) => `b${n}`);
  return (
    <div className="flex w-full items-end gap-[2px]" style={{ height }} aria-hidden>
      {slots.map((slot, idx) => {
        const clamped = Math.max(0.08, Math.min(1, spark[idx] ?? 0));
        return (
          <span
            key={slot}
            className={cn("h-full flex-1 origin-bottom rounded-[1px] opacity-80", TONE_BG[tone])}
            style={{ transform: `scaleY(${clamped})` }}
          />
        );
      })}
    </div>
  );
}

/**
 * 通用多指标仪表组件（docs/adr-015 §4、06-ui §3.1）：
 * 1×1 正圆单环 → 2×1/4×1 单行胶囊快览 → 2×2 紧凑四宫格 → 4×2/6×3 环形表与实时柱图。
 */
export function MetricsView({ view, size }: { view: MetricsViewData; size: CellSize }) {
  const first = view.items[0];
  if (!first) return null;

  // 1×1 正圆：单个圆环 + 居中读数
  if (size.w === 1 && size.h === 1) {
    return (
      <div className="flex h-full w-full items-center justify-center">
        <Ring ratio={first.ratio} tone={first.tone} size={36} stroke={3}>
          <b className="font-mono text-[9.5px] leading-none font-bold tabular-nums">{first.value}</b>
          <span className="mt-0.5 text-[7px] leading-none text-muted-foreground">{first.label.slice(0, 4)}</span>
        </Ring>
      </div>
    );
  }

  // n×1 单行真胶囊（极适合灵动岛常驻顶行与紧凑首页）
  if (size.h === 1) {
    const count =
      size.w <= 2
        ? Math.min(2, view.items.length)
        : size.w <= 3
          ? Math.min(3, view.items.length)
          : Math.min(4, view.items.length);
    const visible = view.items.slice(0, count);
    if (visible.length === 1) {
      return (
        <div className="flex h-full w-full items-center gap-2">
          <Ring ratio={first.ratio} tone={first.tone} size={28} stroke={2.8} />
          <div className="flex min-w-0 flex-1 flex-col justify-center">
            <span className="truncate text-[10px] leading-tight text-muted-foreground">{first.label}</span>
            <b className="truncate font-mono text-[13px] leading-tight font-semibold tabular-nums">{first.value}</b>
          </div>
        </div>
      );
    }
    return (
      <div className="flex h-full w-full items-center justify-around gap-1.5">
        {visible.map((it) => (
          <div key={it.label} className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
            {size.w >= 4 && it.ratio !== undefined ? (
              <Ring ratio={it.ratio} tone={it.tone} size={22} stroke={2.4} />
            ) : (
              <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_BG[it.tone ?? "accent"])} />
            )}
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-[9px] leading-none font-medium text-muted-foreground">{it.label}</span>
              <b className="mt-0.5 truncate font-mono text-[11.5px] leading-none font-semibold tabular-nums">
                {it.value}
              </b>
            </div>
          </div>
        ))}
      </div>
    );
  }

  // 2×2 紧凑卡片：1 项大圆环或 2～4 项紧凑小格
  if (size.w <= 2 && size.h === 2) {
    if (view.items.length === 1) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-between py-0.5">
          <span className="w-full truncate text-center text-[10px] font-medium text-muted-foreground">
            {view.title}
          </span>
          <Ring ratio={first.ratio} tone={first.tone} size={52} stroke={4}>
            <b className="font-mono text-[12px] leading-none font-bold tabular-nums">{first.value}</b>
          </Ring>
          <span className="w-full truncate text-center font-mono text-[9.5px] text-muted-foreground">
            {first.sub ?? first.label}
          </span>
        </div>
      );
    }
    return (
      <div className="grid h-full w-full grid-cols-2 gap-1.5">
        {view.items.slice(0, 4).map((it) => (
          <div key={it.label} className="flex min-w-0 flex-col justify-center rounded-lg bg-secondary/45 px-1.5 py-1">
            <span className="truncate text-[9px] leading-none text-muted-foreground">{it.label}</span>
            <b
              className={cn(
                "mt-1 truncate font-mono text-[11.5px] leading-none font-semibold tabular-nums",
                TONE_TEXT[it.tone ?? "accent"],
              )}
            >
              {it.value}
            </b>
          </div>
        ))}
      </div>
    );
  }

  // 宽卡（4×2、5×2、6×3 等）：抬头 + 多环 + 迷你实时柱图
  const tall = size.h >= 3;
  const cols = view.items.length <= 2 ? "grid-cols-2" : view.items.length === 3 ? "grid-cols-3" : "grid-cols-4";
  const ringSize = tall ? 44 : 34;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[11px] font-semibold tracking-tight">{view.title}</span>
        {view.subtitle ? (
          <span className="truncate font-mono text-[10px] text-muted-foreground tabular-nums">{view.subtitle}</span>
        ) : null}
      </div>
      <div className={cn("grid min-h-0 flex-1 gap-1.5", tall && view.items.length === 4 ? "grid-cols-2" : cols)}>
        {view.items.map((it) => (
          <div
            key={it.label}
            className="flex min-w-0 flex-col justify-between gap-1 rounded-xl bg-secondary/40 px-2 py-1.5"
          >
            <div className="flex items-center gap-1.5">
              {it.ratio !== undefined ? (
                <Ring ratio={it.ratio} tone={it.tone} size={ringSize} stroke={3}>
                  <b className="font-mono text-[9.5px] leading-none font-bold tabular-nums">{it.value}</b>
                </Ring>
              ) : (
                <i aria-hidden className={cn("size-2 shrink-0 rounded-full", TONE_BG[it.tone ?? "accent"])} />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[10px] font-medium text-muted-foreground">{it.label}</span>
                {it.ratio === undefined ? (
                  <b className="truncate font-mono text-[12px] font-semibold tabular-nums">{it.value}</b>
                ) : null}
                {it.sub ? (
                  <span className="truncate font-mono text-[9.5px] text-muted-foreground tabular-nums">{it.sub}</span>
                ) : null}
              </div>
            </div>
            {it.spark && it.spark.length > 0 ? (
              <SparkBars spark={it.spark} tone={it.tone} height={tall ? 20 : 12} />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
