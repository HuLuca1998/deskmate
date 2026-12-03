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
  height = 14,
}: {
  spark: readonly number[];
  tone?: Tone;
  height?: number;
}) {
  if (spark.length === 0) return null;
  const slots = Array.from({ length: spark.length }, (_, n) => `b${n}`);
  return (
    <div className="flex w-full items-end gap-[1.5px]" style={{ height }} aria-hidden>
      {slots.map((slot, idx) => {
        const clamped = Math.max(0.1, Math.min(1, spark[idx] ?? 0));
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
 * 按物理格子宽高自适应排版，确保小胶囊与 4×2 卡片绝不裁字：
 * 1×1 正圆单环 → n×1 胶囊快览 → 2×2 英雄+双格/四宫格 → 4×2 竖向仪表柱 → 6×3 宽幅仪表盘。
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
    // 紧凑 4×1 放 4 项时省去占宽圆环，改用色点+上下紧凑读数，确保数字完整不裁切
    const tight = size.w <= visible.length;
    return (
      <div className="flex h-full w-full items-center divide-x divide-border/50">
        {visible.map((it) =>
          tight ? (
            <div key={it.label} className="flex min-w-0 flex-1 flex-col items-center justify-center px-1">
              <div className="flex items-center gap-1">
                <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_BG[it.tone ?? "accent"])} />
                <span className="truncate text-[8.5px] leading-none font-medium text-muted-foreground">{it.label}</span>
              </div>
              <b className="mt-0.5 max-w-full truncate font-mono text-[10.5px] leading-none font-semibold tabular-nums">
                {it.value}
              </b>
            </div>
          ) : (
            <div key={it.label} className="flex min-w-0 flex-1 items-center justify-center gap-1.5 px-1.5">
              {it.ratio !== undefined ? (
                <Ring ratio={it.ratio} tone={it.tone} size={20} stroke={2.4} />
              ) : (
                <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", TONE_BG[it.tone ?? "accent"])} />
              )}
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-[9px] leading-none font-medium text-muted-foreground">{it.label}</span>
                <b className="mt-0.5 truncate font-mono text-[11px] leading-none font-semibold tabular-nums">
                  {it.value}
                </b>
              </div>
            </div>
          ),
        )}
      </div>
    );
  }

  // 2×2 紧凑卡片：1 项大圆环；3 项上 1 英雄跨两列 + 下 2 项（不留空洞）；2/4 项均匀网格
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
    const hero3 = view.items.length === 3;
    return (
      <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-1.5">
        {view.items.slice(0, 4).map((it, idx) =>
          hero3 && idx === 0 ? (
            <div
              key={it.label}
              className="col-span-2 flex min-w-0 items-center justify-between gap-2 rounded-lg bg-secondary/45 px-2 py-1"
            >
              <div className="flex min-w-0 flex-col">
                <span className="truncate text-[9px] leading-none text-muted-foreground">{it.label}</span>
                <b
                  className={cn(
                    "mt-1 truncate font-mono text-[13px] leading-none font-bold tabular-nums",
                    TONE_TEXT[it.tone ?? "accent"],
                  )}
                >
                  {it.value}
                </b>
              </div>
              {it.ratio !== undefined ? <Ring ratio={it.ratio} tone={it.tone} size={28} stroke={3} /> : null}
            </div>
          ) : (
            <div key={it.label} className="flex min-w-0 flex-col justify-center rounded-lg bg-secondary/45 px-1.5 py-1">
              <span className="truncate text-[8.5px] leading-none text-muted-foreground">{it.label}</span>
              <b
                className={cn(
                  "mt-1 truncate font-mono text-[11px] leading-none font-semibold tabular-nums",
                  TONE_TEXT[it.tone ?? "accent"],
                )}
              >
                {it.value}
              </b>
            </div>
          ),
        )}
      </div>
    );
  }

  // 宽卡（4×2、5×2、6×3 等）：抬头 + 多环 + 迷你实时柱图
  const tall = size.h >= 3;
  // 4×2 放 3~4 项时列宽仅 ~44px，改为竖排小环+底部标签，避免横向挤压裁字
  const verticalCols = !tall && size.w <= 4 && view.items.length >= 3;
  const cols = view.items.length <= 2 ? "grid-cols-2" : view.items.length === 3 ? "grid-cols-3" : "grid-cols-4";
  const ringSize = tall ? 44 : verticalCols ? 30 : 34;

  return (
    <div className="flex h-full w-full flex-col justify-between gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="truncate text-[11px] font-semibold tracking-tight">{view.title}</span>
        {view.subtitle ? (
          <span className="truncate font-mono text-[9.5px] text-muted-foreground tabular-nums">{view.subtitle}</span>
        ) : null}
      </div>
      <div className={cn("grid min-h-0 flex-1 gap-1.5", tall && view.items.length === 4 ? "grid-cols-2" : cols)}>
        {view.items.map((it) =>
          verticalCols ? (
            <div
              key={it.label}
              className="flex min-w-0 flex-col items-center justify-between rounded-xl bg-secondary/40 px-1 py-1.5"
            >
              {it.ratio !== undefined ? (
                <Ring ratio={it.ratio} tone={it.tone} size={ringSize} stroke={2.8}>
                  <b className="font-mono text-[8.5px] leading-none font-bold tabular-nums">{it.value}</b>
                </Ring>
              ) : (
                <div className="flex h-[30px] w-full flex-col items-center justify-center">
                  <b
                    className={cn(
                      "max-w-full truncate font-mono text-[9.5px] leading-tight font-bold tabular-nums",
                      TONE_TEXT[it.tone ?? "accent"],
                    )}
                  >
                    {it.value}
                  </b>
                  {it.sub ? (
                    <span className="max-w-full truncate font-mono text-[8px] leading-none text-muted-foreground tabular-nums">
                      {it.sub}
                    </span>
                  ) : null}
                </div>
              )}
              <span className="max-w-full truncate text-[8.5px] leading-none font-medium text-muted-foreground">
                {it.label}
              </span>
              {it.spark && it.spark.length > 0 ? (
                <SparkBars spark={it.spark} tone={it.tone} height={9} />
              ) : (
                <span className="h-[9px]" />
              )}
            </div>
          ) : (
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
          ),
        )}
      </div>
    </div>
  );
}
