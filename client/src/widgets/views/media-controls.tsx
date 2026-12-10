import { Music, Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { progressAt } from "../system/media.ts";

/** 封面、进度条与播放控制共用件（media-view.tsx 与 lyrics-view.tsx 共用） */

const ART_BASE =
  "relative grid shrink-0 place-items-center overflow-hidden text-primary-foreground shadow-[inset_0_0_0_1px_var(--border)] [background:linear-gradient(140deg,var(--primary),color-mix(in_srgb,var(--primary)_35%,var(--card)))]";

const CTRL_BTN =
  "dm-press-icon grid shrink-0 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none";

const stop = (event: React.PointerEvent) => event.stopPropagation();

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

/** 播放进度条：Web Animations API 线性推 scaleX（纯 transform，零 rAF） */
export function MediaProgress({
  positionMs,
  durationMs,
  atMs,
  rate,
  playing,
  hideWhenUnknown,
  trackClassName,
  barClassName,
}: {
  positionMs: number;
  durationMs: number;
  atMs: number;
  rate: number;
  playing: boolean;
  hideWhenUnknown?: boolean;
  trackClassName: string;
  barClassName: string;
}) {
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const p = progressAt(
      {
        shape: "media",
        title: "",
        artist: "",
        playing,
        positionMs,
        durationMs,
        atMs,
        rate,
        available: true,
      },
      Date.now(),
    );
    el.style.transform = `scaleX(${p})`;
    if (!playing || rate <= 0 || durationMs <= 0 || p >= 1) return;
    const remaining = (durationMs * (1 - p)) / rate;
    const anim = el.animate([{ transform: `scaleX(${p})` }, { transform: "scaleX(1)" }], {
      duration: remaining,
      easing: "linear",
      fill: "forwards",
    });
    return () => anim.cancel();
  }, [positionMs, durationMs, atMs, rate, playing]);
  if (hideWhenUnknown && durationMs <= 0) return null;
  return (
    <span aria-hidden className={trackClassName}>
      <i ref={bar} className={cn("block h-full origin-left", barClassName)} />
    </span>
  );
}

/** 单枚播放 / 暂停圆形按钮 */
export function PlayToggleButton({
  playing,
  disabled,
  sizeClass,
  iconClass,
  idleClass = "bg-secondary/80 text-foreground hover:bg-accent",
  className,
  onToggle,
}: {
  playing: boolean;
  disabled: boolean;
  sizeClass: string;
  iconClass: string;
  idleClass?: string;
  className?: string;
  onToggle(): void;
}) {
  const { t } = useT();
  const label = t(playing ? "widgets:media.pause" : "widgets:media.play");
  return (
    <Tip label={label} disabled={disabled}>
      <button
        type="button"
        className={cn(
          CTRL_BTN,
          "disabled:opacity-40",
          sizeClass,
          playing && !disabled ? "bg-primary text-primary-foreground hover:bg-primary/90" : idleClass,
          className,
        )}
        aria-label={label}
        aria-pressed={playing}
        disabled={disabled}
        onPointerDown={stop}
        onClick={onToggle}
      >
        {playing ? (
          <Pause className={iconClass} fill="currentColor" />
        ) : (
          <Play className={cn(iconClass, "translate-x-[0.5px]")} fill="currentColor" />
        )}
      </button>
    </Tip>
  );
}

/** 单枚上一首 / 下一首圆形按钮 */
export function StepButton({
  dir,
  disabled,
  sizeClass,
  iconClass,
  hoverClass = "hover:bg-secondary hover:text-foreground",
  onStep,
}: {
  dir: "prev" | "next";
  disabled: boolean;
  sizeClass: string;
  iconClass: string;
  hoverClass?: string;
  onStep(): void;
}) {
  const { t } = useT();
  const label = t(dir === "prev" ? "widgets:media.prev" : "widgets:media.next");
  const Icon = dir === "prev" ? SkipBack : SkipForward;
  return (
    <Tip label={label} disabled={disabled}>
      <button
        type="button"
        className={cn(CTRL_BTN, "text-muted-foreground disabled:opacity-35", hoverClass, sizeClass)}
        aria-label={label}
        disabled={disabled}
        onPointerDown={stop}
        onClick={onStep}
      >
        <Icon className={iconClass} fill="currentColor" />
      </button>
    </Tip>
  );
}

const TRANSPORT_SIZES = {
  tight: { btn: "size-5", icon: "size-2.5" },
  compact: { btn: "size-6", icon: "size-3" },
  regular: { btn: "size-7", icon: "size-3.5" },
} as const;

/** 三键紧凑胶囊播控（上一首 / 播停 / 下一首） */
export function TransportControls({
  playing,
  disabled,
  size,
  onPrev,
  onToggle,
  onNext,
}: {
  playing: boolean;
  disabled: boolean;
  size: keyof typeof TRANSPORT_SIZES;
  onPrev(): void;
  onToggle(): void;
  onNext(): void;
}) {
  const { btn, icon } = TRANSPORT_SIZES[size];
  return (
    <span className="flex shrink-0 items-center gap-0.5 rounded-full bg-secondary/75 p-0.5 shadow-[inset_0_0_0_1px_var(--border)]">
      <StepButton
        dir="prev"
        disabled={disabled}
        sizeClass={btn}
        iconClass={icon}
        hoverClass="hover:bg-accent hover:text-foreground"
        onStep={onPrev}
      />
      <PlayToggleButton
        playing={playing}
        disabled={disabled}
        sizeClass={btn}
        iconClass={icon}
        idleClass="bg-accent/80 text-foreground hover:bg-accent"
        onToggle={onToggle}
      />
      <StepButton
        dir="next"
        disabled={disabled}
        sizeClass={btn}
        iconClass={icon}
        hoverClass="hover:bg-accent hover:text-foreground"
        onStep={onNext}
      />
    </span>
  );
}
