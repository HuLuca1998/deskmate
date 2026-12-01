import type { CellSize } from "../../panels/home/grid.ts";
import type { WidgetView } from "../registry.ts";

type Lyrics = Extract<WidgetView, { shape: "lyrics" }>;

/**
 * 歌词（docs/adr-010-歌词插件.md §4）：先只画两行字，当前这句大、第二行淡。
 * 逐字填色（按进度推算、scaleX 遮罩）以后由组件库那边定样子时补上；这里只把数据接通。
 * 只有一行高的格子放不下第二行，只画当前这句。
 */
export function LyricsView({ view, size }: { view: Lyrics; size: CellSize }) {
  return (
    <div className="flex h-full min-w-0 flex-col justify-center gap-0.5" title={view.line.text}>
      <b className="truncate text-[15px] leading-snug font-semibold">{view.line.text}</b>
      {view.next && size.h > 1 ? <small className="truncate text-xs text-muted-foreground">{view.next}</small> : null}
    </div>
  );
}
