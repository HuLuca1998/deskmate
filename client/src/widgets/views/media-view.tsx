import { Tip } from "../../components/tooltip.tsx";
import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetAction, WidgetView } from "../registry.ts";
import { CoverArt, MediaProgress, PlayToggleButton, StepButton } from "./media-controls.tsx";

type Media = Extract<WidgetView, { shape: "media" }>;

/**
 * 正在播放（参照 Apple 控制中心液态玻璃，docs/rules/06-ui.md §3.1）：
 * - 2×1 真胶囊：左侧圆形封面 + 右侧圆形播停钮；
 * - 2×2 竖排方圆卡：左上圆角封面、中部歌名/歌手、底部三枚切歌控制钮；
 * - 4×2 横排宽卡：左侧同心大封面、右侧歌名/歌手、WAAPI 进度条与圆形播控。
 */
export function MediaView({ view, size, act }: { view: Media; size: CellSize; act(a: WidgetAction): void }) {
  const off = !view.available;

  const playBtn = (compact: boolean) => (
    <PlayToggleButton
      playing={view.playing}
      disabled={off}
      sizeClass={compact ? "size-7" : "size-8"}
      iconClass={compact ? "size-3" : "size-3.5"}
      idleClass="bg-secondary text-foreground hover:bg-accent"
      onToggle={() => act({ type: "press", id: "play" })}
    />
  );

  const stepBtn = (dir: "prev" | "next", compact: boolean) => (
    <StepButton
      dir={dir}
      disabled={off}
      sizeClass={compact ? "size-6" : "size-7"}
      iconClass={compact ? "size-3" : "size-3.5"}
      onStep={() => act({ type: "press", id: dir })}
    />
  );

  if (size.h < 2) {
    const trackLabel = view.artist ? `${view.title} · ${view.artist}` : view.title;
    return (
      <div className="flex h-full items-center justify-between gap-2">
        <Tip label={trackLabel}>
          <span className="inline-flex">
            <CoverArt src={view.artwork} className="size-7 rounded-full" />
          </span>
        </Tip>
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
          <b className="block truncate text-caption font-semibold text-foreground">{view.title}</b>
          <small className="block truncate text-2xs text-muted-foreground">{view.artist}</small>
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
        <b className="truncate text-body leading-tight font-semibold text-foreground">{view.title}</b>
        <small className="mt-0.5 truncate text-caption text-muted-foreground">{view.artist}</small>
        <MediaProgress
          positionMs={view.positionMs}
          durationMs={view.durationMs}
          atMs={view.atMs}
          rate={view.rate}
          playing={view.playing}
          trackClassName="mt-auto mb-1.5 h-1.5 overflow-hidden rounded-full bg-secondary"
          barClassName="rounded-full bg-primary"
        />
        <span className="flex items-center justify-between px-0.5">
          {stepBtn("prev", false)}
          {playBtn(false)}
          {stepBtn("next", false)}
        </span>
      </div>
    </div>
  );
}
