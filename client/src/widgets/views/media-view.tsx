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
  "relative grid shrink-0 place-items-center overflow-hidden rounded-[calc(var(--tile-radius)-6px)] text-primary-foreground shadow-[inset_0_0_0_1px_var(--border)] [background:linear-gradient(140deg,var(--primary),color-mix(in_srgb,var(--primary)_35%,var(--card)))]";

/** 封面：后台 decode() 完再淡入换上，避免闪白 */
function Art({ src, className }: { src: string | undefined; className: string }) {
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
    <span aria-hidden className={`${ART_BASE} ${className}`}>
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
 * 正在播放（参照 Apple 控制中心，docs/rules/06-ui.md §3.1）：
 * 4×2 左侧同心大封面，右侧歌名/歌手、饱满进度条与主次分明的圆形播放控制；
 * 2×1 紧凑小封面 + 圆形播停钮。读不到时按钮置灰。
 */
export function MediaView({ view, size, act }: { view: Media; size: CellSize; act(a: WidgetAction): void }) {
  const { t } = useT();
  const playLabel = t(view.playing ? "widgets:media.pause" : "widgets:media.play");
  const off = !view.available;

  const playBtn = (primary: boolean) => (
    <button
      type="button"
      className={cn(
        "grid place-items-center rounded-full transition-[background-color,color,transform] duration-(--dur-1) outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-40 motion-reduce:transition-none",
        primary
          ? "size-8 bg-secondary text-foreground hover:bg-accent"
          : "size-7 bg-secondary/85 text-foreground hover:bg-accent",
        view.playing && !off && "bg-primary text-primary-foreground hover:bg-primary/90",
      )}
      title={playLabel}
      aria-label={playLabel}
      aria-pressed={view.playing}
      disabled={off}
      onPointerDown={stop}
      onClick={() => act({ type: "press", id: "play" })}
    >
      {view.playing ? (
        <Pause className={primary ? "size-3.5" : "size-3"} fill="currentColor" />
      ) : (
        <Play className={cn(primary ? "size-3.5" : "size-3", "translate-x-[0.5px]")} fill="currentColor" />
      )}
    </button>
  );

  if (size.h < 2) {
    return (
      <div
        className="flex h-full items-center justify-between gap-2"
        title={view.artist ? `${view.title} · ${view.artist}` : view.title}
      >
        <Art src={view.artwork} className="size-7 rounded-md" />
        {playBtn(false)}
      </div>
    );
  }

  return (
    <div className="flex h-full gap-3">
      <Art src={view.artwork} className="aspect-square h-full" />
      <div className="flex min-w-0 flex-1 flex-col">
        <b className="truncate text-[13.5px] leading-tight font-semibold text-foreground">{view.title}</b>
        <small className="mt-0.5 truncate text-[11.5px] text-muted-foreground">{view.artist}</small>
        <Progress view={view} />
        <span className="flex items-center justify-between px-0.5">
          <button
            type="button"
            className="grid size-7 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none"
            title={t("widgets:media.prev")}
            aria-label={t("widgets:media.prev")}
            disabled={off}
            onPointerDown={stop}
            onClick={() => act({ type: "press", id: "prev" })}
          >
            <SkipBack className="size-3.5" fill="currentColor" />
          </button>
          {playBtn(true)}
          <button
            type="button"
            className="grid size-7 place-items-center rounded-full text-muted-foreground transition-[background-color,color,transform] duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.9] disabled:pointer-events-none disabled:opacity-35 motion-reduce:transition-none"
            title={t("widgets:media.next")}
            aria-label={t("widgets:media.next")}
            disabled={off}
            onPointerDown={stop}
            onClick={() => act({ type: "press", id: "next" })}
          >
            <SkipForward className="size-3.5" fill="currentColor" />
          </button>
        </span>
      </div>
    </div>
  );
}
