import { Music, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetAction, WidgetView } from "../registry.ts";
import { progressAt } from "../system/media.ts";

type Media = Extract<WidgetView, { shape: "media" }>;

/** 封面的底：没有封面（或还没取到）时，用强调色铺一块渐变，中间一个音符 */
const ART_BASE =
  "relative grid shrink-0 place-items-center overflow-hidden rounded-[calc(var(--tile-radius)*0.55)] text-primary-foreground [background:linear-gradient(140deg,var(--primary),color-mix(in_srgb,var(--primary)_35%,var(--card)))]";

/**
 * 封面。换歌时先在后台把新图解码好再换上（decode()），不然会先闪一下空白；
 * 解码失败（坏图）就还是音符。
 */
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
      <Music className="size-[45%] opacity-85" />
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

/** 按钮按下时别让外面当成拖动的开始 */
const stop = (event: React.PointerEvent) => event.stopPropagation();

/**
 * 进度条。放着的时候每帧按 atMs、rate 推一次，只改这一根条的 transform（scaleX，08-motion §1），
 * 不重画整格、不每秒 setState。暂停或不知道总长时只算一次。
 */
function Progress({ view }: { view: Media }) {
  const bar = useRef<HTMLElement>(null);
  // 画之前先摆好（layout effect），不先闪一帧满格；不用 Tailwind 的 scale-x-*：它写的是 scale 属性，会和这里的 transform 叠在一起
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const paint = () => {
      el.style.transform = `scaleX(${progressAt(view, Date.now())})`;
    };
    paint();
    if (!view.playing || view.rate <= 0 || view.durationMs <= 0) return;
    let frame = requestAnimationFrame(function loop() {
      paint();
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [view]);
  return (
    <span className="mt-auto mb-1 h-1 overflow-hidden rounded-full bg-secondary">
      <i ref={bar} className="block h-full origin-left rounded-full bg-primary" />
    </span>
  );
}

/**
 * 正在播放。大的（4×2）：封面、歌名、歌手、进度、三个按钮；小的（2×1）：封面和播放暂停。
 * 读不到这台电脑的播放信息（available 为 false）时照常画，按钮置灰。
 */
export function MediaView({ view, size, act }: { view: Media; size: CellSize; act(a: WidgetAction): void }) {
  const { t } = useT();
  const playLabel = t(view.playing ? "widgets:media.pause" : "widgets:media.play");
  const off = !view.available;
  const play = (
    <Button
      variant="ghost"
      size="icon-sm"
      className="rounded-full"
      title={playLabel}
      aria-label={playLabel}
      aria-pressed={view.playing}
      disabled={off}
      onPointerDown={stop}
      onClick={() => act({ type: "press", id: "play" })}
    >
      {view.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
    </Button>
  );
  if (size.h < 2) {
    return (
      <div
        className="flex h-full items-center justify-between gap-1.5"
        title={view.artist ? `${view.title} · ${view.artist}` : view.title}
      >
        <Art src={view.artwork} className="size-7" />
        {play}
      </div>
    );
  }
  return (
    <div className="flex h-full gap-3">
      <Art src={view.artwork} className="aspect-square h-full" />
      <div className="flex min-w-0 flex-1 flex-col">
        <b className="truncate text-[13px] leading-tight font-semibold">{view.title}</b>
        <small className="truncate text-xs text-muted-foreground">{view.artist}</small>
        <Progress view={view} />
        <span className="-mx-1 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon-xs"
            title={t("widgets:media.prev")}
            aria-label={t("widgets:media.prev")}
            disabled={off}
            onPointerDown={stop}
            onClick={() => act({ type: "press", id: "prev" })}
          >
            <SkipBack fill="currentColor" />
          </Button>
          {play}
          <Button
            variant="ghost"
            size="icon-xs"
            title={t("widgets:media.next")}
            aria-label={t("widgets:media.next")}
            disabled={off}
            onPointerDown={stop}
            onClick={() => act({ type: "press", id: "next" })}
          >
            <SkipForward fill="currentColor" />
          </Button>
        </span>
      </div>
    </div>
  );
}
