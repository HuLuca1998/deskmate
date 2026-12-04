import { Music, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetAction, WidgetView } from "../registry.ts";
import { progressAt } from "../system/media.ts";

type Media = Extract<WidgetView, { shape: "media" }>;

/** 封面的底：同心圆角，没封面时用强调色铺柔和渐变 */
const ART_BASE =
  "relative grid shrink-0 place-items-center overflow-hidden text-primary-foreground shadow-[inset_0_0_0_1px_var(--border)] [background:linear-gradient(140deg,var(--primary),color-mix(in_srgb,var(--primary)_35%,var(--card)))]";

/** 封面：后台 decode() 完再换上，避免闪白 */
export function CoverArt({ src, className }: { src: string | undefined; className: string }) {
  const [shown, setShown] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!src) {
      setShown(undefined);
      return;
    }
    let live = true;
    const img = new Image();
    img.decoding = "async";
    img.src = src;
    img.decode().then(
      () => {
        if (live) setShown(src);
      },
      () => {
        if (live) setShown(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [src]);
  return (
    <span aria-hidden className={cn(ART_BASE, className)}>
      <Music className="size-[42%] opacity-85" />
      {shown ? (
        <img
          src={shown}
          alt=""
          decoding="async"
          draggable={false}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
}

const stop = (event: React.PointerEvent) => event.stopPropagation();

/** 进度条：Web Animations API 推 scaleX（纯 transform，0 rAF） */
function Progress({ view }: { view: Media }) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const now = Date.now();
    const p = progressAt(view, now);
    el.style.transform = `scaleX(${p})`;
    if (!view.playing || view.rate <= 0 || view.durationMs <= 0 || p >= 1) return;
    const remaining = (view.durationMs * (1 - p)) / view.rate;
    const anim = el.animate([{ transform: `scaleX(${p})` }, { transform: "scaleX(1)" }], {
      duration: remaining,
      easing: "linear",
      fill: "forwards",
    });
    return () => anim.cancel();
  }, [view]);
  return (
    <span className="mt-auto mb-1.5 h-1.5 overflow-hidden rounded-full bg-secondary">
      <i ref={bar} className="block h-full origin-left rounded-full bg-primary" />
    </span>
  );
}

/**
 * 正在播放（参照 Apple 控制中心液态玻璃，docs/rules/06-ui.md §3.1）：
 * - 2×1 真胶囊：左侧圆形封面 + 右侧圆形播停钮；
 * - 2×2 竖排方圆卡：左上圆角封面、中部歌名/歌手、底部三枚切歌控制钮；
 * - 4×2 横排宽卡：左侧同心大封面、右侧歌名/歌手、WAAPI 进度条与圆形播控。
 */
export function MediaView({ view, size, act }: { view: Media; size: CellSize; act(a: WidgetAction): void }) {
  const { t } = useT();
  const playLabel = t(view.playing ? "widgets:media.pause" : "widgets:media.play");
  const off = !view.available;

  const playBtn = (compact: boolean) => (
    <button
      type="button"
      className={cn(
        "grid place-items-center rounded-full transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none",
        compact ? "size-7" : "size-8",
        view.playing && !off
          ? "bg-primary text-primary-foreground hover:bg-primary/90"
          : "bg-secondary text-foreground hover:bg-accent",
      )}
      title={playLabel}
      aria-label={playLabel}
      aria-pressed={view.playing}
      disabled={off}
      onPointerDown={stop}
      onClick={() => act({ type: "press", id: "play" })}
    >
      {view.playing ? (
        <Pause className={compact ? "size-3" : "size-3.5"} fill="currentColor" />
      ) : (
        <Play className={cn(compact ? "size-3" : "size-3.5", "translate-x-[0.5px]")} fill="currentColor" />
      )}
    </button>
  );

  const stepBtn = (dir: "prev" | "next", compact: boolean) => {
    const label = t(dir === "prev" ? "widgets:media.prev" : "widgets:media.next");
    const Icon = dir === "prev" ? SkipBack : SkipForward;
    return (
      <button
        type="button"
        className={cn(
          "grid place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none",
          compact ? "size-6" : "size-7",
        )}
        title={label}
        aria-label={label}
        disabled={off}
        onPointerDown={stop}
        onClick={() => act({ type: "press", id: dir })}
      >
        <Icon className={compact ? "size-3" : "size-3.5"} fill="currentColor" />
      </button>
    );
  };

  if (size.h < 2) {
    return (
      <div
        className="flex h-full items-center justify-between gap-2"
        title={view.artist ? `${view.title} · ${view.artist}` : view.title}
      >
        <CoverArt src={view.artwork} className="size-7 rounded-full" />
        {playBtn(true)}
      </div>
    );
  }

  // 2×2 竖排 Apple 控制中心卡片：左上小圆角封面 + 歌名/歌手 + 底部三枚播控
  if (size.w <= 2) {
    return (
      <div className="flex h-full flex-col justify-between">
        <CoverArt src={view.artwork} className="size-8 rounded-[10px]" />
        <div className="min-w-0 leading-tight">
          <b className="block truncate text-[11.5px] font-semibold text-foreground">{view.title}</b>
          <small className="block truncate text-[10px] text-muted-foreground">{view.artist}</small>
        </div>
        <span className="flex items-center justify-between">
          {stepBtn("prev", true)}
          {playBtn(true)}
          {stepBtn("next", true)}
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-full gap-2.5">
      <CoverArt src={view.artwork} className="aspect-square h-full rounded-[calc(var(--tile-radius)-8px)]" />
      <div className="flex min-w-0 flex-1 flex-col">
        <b className="truncate text-[13px] leading-tight font-semibold text-foreground">{view.title}</b>
        <small className="mt-0.5 truncate text-[11px] text-muted-foreground">{view.artist}</small>
        <Progress view={view} />
        <span className="flex items-center justify-between px-0.5">
          {stepBtn("prev", false)}
          {playBtn(false)}
          {stepBtn("next", false)}
        </span>
      </div>
    </div>
  );
}
