import { Component, type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { useT } from "../i18n/use-t.ts";
import type { CellSize, HomeItem } from "../panels/home/grid.ts";
import { PluginPageTile } from "../plugins/plugin-page-tile.tsx";
import type { WidgetAction, WidgetContext, WidgetSpec, WidgetView } from "./registry.ts";
import { RemoveBadge } from "./remove-badge.tsx";
import { ResizeHandle } from "./resize-handle.tsx";
import { LauncherView, MeterView, SliderView, ToggleView } from "./views/control-views.tsx";
import { shouldHideLyrics } from "./views/lyrics-timing.ts";
import { LyricsView } from "./views/lyrics-view.tsx";
import { MediaView } from "./views/media-view.tsx";
import { MetricsView } from "./views/metrics-view.tsx";

/**
 * 一个组件格：把组件交来的数据画出来（adr-004 §8：组件只交数据，界面层来画）。
 * 只按格子排版：字号、留白按 1×1 = 44 的基准写，用 --w、--h（占几格）调，缩放由首页统一做。
 * 每一格包一层出错兜底：一个组件出错只坏它自己那一格，不连累别的（docs/rules/13-client.md）。
 */

function useView(spec: WidgetSpec, size: CellSize): WidgetView {
  const { t, locale } = useT();
  const ctx: WidgetContext = { locale, t };
  const [view, setView] = useState(() => spec.view(size, ctx));
  // biome-ignore lint/correctness/useExhaustiveDependencies: ctx 每次渲染都是新的；换语言时 locale 变，已在依赖里
  useEffect(() => {
    // 内容变了只换文字，不重建这一格：重建会让入场动画重播，看着就是在抖
    setView(spec.view(size, ctx));
    return spec.subscribe?.(() => setView(spec.view(size, ctx)));
  }, [spec, size, locale]);
  return view;
}

/** 不是问候、时间这两种的：交给 views/ 里对应的那一种 */
function ControlBody({ view, size, act }: { view: WidgetView; size: CellSize; act(a: WidgetAction): void }) {
  switch (view.shape) {
    case "media":
      return <MediaView view={view} size={size} act={act} />;
    case "toggle":
      return <ToggleView view={view} size={size} act={act} />;
    case "slider":
      return <SliderView view={view} size={size} act={act} />;
    case "launcher":
      return <LauncherView view={view} size={size} act={act} />;
    case "meter":
      return <MeterView view={view} size={size} />;
    case "lyrics":
      return <LyricsView view={view} size={size} />;
    case "metrics":
      return <MetricsView view={view} size={size} />;
    default:
      return null;
  }
}

function Body({ view }: { view: WidgetView }) {
  if (view.shape !== "heading" && view.shape !== "figure") return null;
  if (view.shape === "heading") {
    return (
      <div>
        <h1 className="m-0 text-[32px] leading-[1.12] font-bold tracking-[-0.028em]">{view.title}</h1>
        {view.note ? <p className="mt-[7px] mb-0 text-sm text-muted-foreground">{view.note}</p> : null}
      </div>
    );
  }
  const longFigure = view.value.length >= 7;
  return (
    <div className="flex h-full flex-col justify-end gap-1 in-data-[short]:items-center in-data-[short]:justify-center">
      <b
        className={cn(
          "font-mono leading-none font-semibold tracking-[-0.03em] tabular-nums",
          longFigure
            ? "[font-size:calc(min(var(--w)*7.4px,var(--h)*16px))]"
            : "[font-size:calc(min(var(--w)*11px,var(--h)*19px))]",
        )}
      >
        {view.value}
      </b>
      {view.caption ? <small className="text-xs text-muted-foreground">{view.caption}</small> : null}
    </div>
  );
}

function TileView({
  spec,
  item,
  showEmptyPlaceholder,
}: {
  spec: WidgetSpec;
  item: HomeItem;
  showEmptyPlaceholder: boolean;
}) {
  const { t } = useT();
  const view = useView(spec, item);
  const act = (action: WidgetAction) => spec.act?.(action);
  // 演示、占位的标记：宽、高的格子标字；窄的、矮的放不下字，角上一个小点，悬停说明（不挡内容）
  const mark = spec.demo ? "demo" : spec.stub ? "stub" : undefined;
  const wide = item.h > 1 && (item.w >= 4 || mark === "demo");
  const demo = !mark ? null : wide ? (
    <Badge variant="secondary" title={t(`common:${mark}Hint`)} className="pointer-events-none">
      {t(`common:${mark}`)}
    </Badge>
  ) : (
    <i
      role="img"
      title={t(`common:${mark}Hint`)}
      aria-label={t(`common:${mark}`)}
      className="block size-1.5 rounded-full bg-warn"
    />
  );
  // 开关与单行滑杆：正圆 / 胶囊本身就是这一格，绝不套外层方盒子（docs/rules/06-ui.md §3.1）
  if (view.shape === "toggle") return <ToggleView view={view} size={item} act={act} />;
  if (view.shape === "slider" && item.h === 1) {
    return (
      <div className="relative h-full">
        <SliderView view={view} size={item} act={act} />
        {demo ? <span className="pointer-events-none absolute top-1.5 right-3 flex opacity-75">{demo}</span> : null}
      </div>
    );
  }
  // 透明纯歌词，或无播控且无字/未播放的歌词：不画卡片底和描边，自动保持透明（product.md 第 73、84 条）
  if (view.shape === "lyrics" && (view.transparent || shouldHideLyrics(view))) {
    return <LyricsView view={view} size={item} emptyLabel={showEmptyPlaceholder ? t(spec.name) : undefined} />;
  }
  // 插件的页面组件：卡片底和插件名由它自己画，不再套一层卡片
  if (view.shape === "page") return <PluginPageTile view={view} />;
  const isCircle = item.w === 1 && item.h === 1;
  const isPill = item.h === 1 && !isCircle;
  const fullBleed = view.shape === "lyrics";
  if (view.shape !== "heading" && view.shape !== "figure") {
    return (
      <Card
        data-short={item.h === 1 ? "" : undefined}
        // Apple 控制中心式液态玻璃表面：1×1 正圆，单行满圆角胶囊，2 行及以上大圆角方圆卡，伪元素淡入悬停阴影（06-ui §3.1、08-motion §1）
        className={cn(
          "relative h-full gap-0 border-0 shadow-tile ring-0 [background:var(--tile-surface)] transition-[translate] duration-(--dur-3) ease-out-soft after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:opacity-0 after:shadow-tile-hover after:transition-opacity after:duration-(--dur-3) hover:-translate-y-0.5 hover:after:opacity-100 motion-reduce:transition-none motion-reduce:hover:translate-y-0",
          isCircle ? "rounded-full" : isPill ? "rounded-(--tile-pill-radius)" : "rounded-tile",
          fullBleed ? "overflow-hidden p-0" : isCircle ? "p-1" : isPill ? "px-2.5 py-0" : "p-2.5",
        )}
      >
        <ControlBody view={view} size={item} act={act} />
        {demo ? (
          <span
            className={
              wide
                ? "absolute top-2 right-2.5 z-10"
                : isPill
                  ? "pointer-events-none absolute top-1.5 right-3 z-10 flex opacity-75"
                  : "pointer-events-none absolute top-2 right-2.5 z-10 flex opacity-75"
            }
          >
            {demo}
          </span>
        ) : null}
      </Card>
    );
  }
  if (view.shape === "heading") {
    // 问候这种一行大字：不画卡片底，直接坐在格子上，演示标记跟在字后面
    return (
      <div className="flex h-full items-end gap-3.5 px-1 pb-2.5">
        <Body view={view} />
        <span className="mb-1.5">{demo}</span>
      </div>
    );
  }
  return (
    <Card
      data-short={isPill ? "" : undefined}
      // 悬停时浮起来：更重的阴影画在伪元素上、只过渡它的透明度，不过渡 box-shadow（docs/rules/08-motion.md §1）
      className={cn(
        "relative h-full gap-0 border-0 shadow-tile ring-0 [background:var(--tile-surface)] transition-[translate] duration-(--dur-3) ease-out-soft after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:opacity-0 after:shadow-tile-hover after:transition-opacity after:duration-(--dur-3) hover:-translate-y-0.5 hover:after:opacity-100",
        isPill ? "rounded-(--tile-pill-radius) px-2.5 py-0" : "rounded-tile px-3.5 py-3",
      )}
    >
      <Body view={view} />
      {demo ? (
        <span className={isPill ? "absolute top-1.5 right-3.5 opacity-75" : "absolute top-2.5 right-2.5"}>{demo}</span>
      ) : null}
    </Card>
  );
}

/** 出错兜底：组件的 view() 抛错时，只把这一格换成一句「出错了」 */
class TileBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** 编辑时这一格要的：拿掉、按下开始拖、右下角拖拽/单点换尺寸、是不是正被拖着（原地只留一块淡影） */
export interface TileEdit {
  onRemove(): void;
  onGrab(event: React.PointerEvent<HTMLElement>): void;
  onResize?(targetW: number, targetH: number): void;
  onCycleSize?(): void;
  /** 这一处支持的可选尺寸超过 1 种才显示右下角弧形手柄 */
  resizable?: boolean;
  lifted: boolean;
  /** 正在退出编辑：减号淡出、组件松开收紧，播完再卸载 */
  leaving?: boolean;
}

export function WidgetTile({
  spec,
  item,
  order,
  edit,
  preview,
}: {
  spec: WidgetSpec;
  item: HomeItem;
  order: number;
  edit?: TileEdit;
  preview?: boolean;
}) {
  const { t } = useT();
  const style = {
    gridColumn: `${item.x + 1} / span ${item.w}`,
    gridRow: `${item.y + 1} / span ${item.h}`,
    "--w": item.w,
    "--h": item.h,
    "--enter-i": order,
  } as CSSProperties;
  const name = t(spec.name);
  return (
    <section
      data-enter-tile=""
      data-key={item.key}
      data-editing={edit ? "" : undefined}
      data-lifted={edit?.lifted ? "" : undefined}
      aria-label={name}
      // 编辑时微微收紧，露出格子之间的缝；抓起来的那个原地只留淡影（product.md 第 50 条）。
      // 收紧用独立的 scale 属性，松手滑落的 transform 动画可以叠在上面
      className={cn(
        "relative min-w-0 transition-[scale,opacity] duration-(--dur-2) ease-out-soft",
        edit &&
          !edit.leaving &&
          "cursor-grab touch-none scale-[0.962] hover:scale-[0.985] active:cursor-grabbing active:scale-[0.945]",
        edit?.lifted && "scale-[0.94] opacity-[0.22]",
      )}
      style={style}
      onPointerDown={edit?.onGrab}
    >
      {/* data-tile-body：撑满的空壳，本身不画东西（灵动岛判断空白处要不要穿透，components/island/island-hit.ts） */}
      <div data-tile-body="" className={cn("h-full", edit && !edit.leaving && "pointer-events-none")}>
        <TileBoundary
          fallback={
            <Card className="h-full justify-center rounded-tile border-0 px-3.5 text-xs text-destructive shadow-tile ring-0">
              {t("common:widgetFailed")}
            </Card>
          }
        >
          <TileView spec={spec} item={item} showEmptyPlaceholder={Boolean(edit || preview)} />
        </TileBoundary>
      </div>
      {edit && !edit.lifted ? (
        <RemoveBadge label={t("shell:home.remove", { name })} leaving={edit.leaving} onRemove={edit.onRemove} />
      ) : null}
      {edit && !edit.lifted && (edit.resizable ?? spec.sizes.length > 1) && edit.onResize && edit.onCycleSize ? (
        <ResizeHandle
          label={t("shell:home.resize", { name })}
          size={item}
          leaving={edit.leaving}
          onResize={edit.onResize}
          onCycleSize={edit.onCycleSize}
        />
      ) : null}
    </section>
  );
}
