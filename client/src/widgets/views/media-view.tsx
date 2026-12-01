import { Music, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetAction, WidgetView } from "../registry.ts";

type Media = Extract<WidgetView, { shape: "media" }>;

/** 封面：没有真封面，用强调色铺一块渐变，中间一个音符 */
function Art({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-[calc(var(--tile-radius)*0.55)] text-primary-foreground [background:linear-gradient(140deg,var(--primary),color-mix(in_srgb,var(--primary)_35%,var(--card)))] ${className}`}
    >
      <Music className="size-[45%] opacity-85" />
    </span>
  );
}

/** 按钮按下时别让外面当成拖动的开始 */
const stop = (event: React.PointerEvent) => event.stopPropagation();

/**
 * 正在播放。大的（4×2）：封面、歌名、歌手、进度、三个按钮；小的（2×1）：封面和播放暂停。
 * 进度条只动 transform（docs/rules/08-motion.md §1）。
 */
export function MediaView({ view, size, act }: { view: Media; size: CellSize; act(a: WidgetAction): void }) {
  const { t } = useT();
  const playLabel = t(view.playing ? "widgets:media.pause" : "widgets:media.play");
  const play = (
    <Button
      variant="ghost"
      size="icon-sm"
      className="rounded-full"
      title={playLabel}
      aria-label={playLabel}
      aria-pressed={view.playing}
      onPointerDown={stop}
      onClick={() => act({ type: "press", id: "play" })}
    >
      {view.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
    </Button>
  );
  if (size.h < 2) {
    return (
      <div className="flex h-full items-center justify-between gap-1.5" title={`${view.title} · ${view.artist}`}>
        <Art className="size-7" />
        {play}
      </div>
    );
  }
  return (
    <div className="flex h-full gap-3">
      <Art className="aspect-square h-full" />
      <div className="flex min-w-0 flex-1 flex-col">
        <b className="truncate pr-11 text-[13px] leading-tight font-semibold">{view.title}</b>
        <small className="truncate text-xs text-muted-foreground">{view.artist}</small>
        <span className="mt-auto mb-1 h-1 overflow-hidden rounded-full bg-secondary">
          <i
            className="block h-full origin-left rounded-full bg-primary transition-transform duration-1000 ease-linear motion-reduce:transition-none"
            style={{ transform: `scaleX(${view.progress})` }}
          />
        </span>
        <span className="-mx-1 flex items-center justify-between">
          <Button
            variant="ghost"
            size="icon-xs"
            title={t("widgets:media.prev")}
            aria-label={t("widgets:media.prev")}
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
