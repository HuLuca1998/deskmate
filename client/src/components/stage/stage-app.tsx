import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { type Morph, readMorph } from "../../../../server/src/contract/stage.ts";
import { reportFrames } from "../../api/diag.ts";
import { reportStep } from "../../api/stage.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { toMs } from "../../lib/css-time.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { DUR } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { dataUrlToBlob } from "./snapshot.ts";

/**
 * 舞台（server/src/windows/stage-window.ts）：岛长成客户端、客户端缩回岛（product.md 第 21、63 条）。
 * 只动 transform 和 opacity（docs/rules/08-motion.md §1）：底块摆在窗口的最终位置，
 * 用「缩成岛」的 transform 起步再放开。
 * 做法和数值照测试客户端（tmp/spike/test-client 的 stage.ts），用户看过、满意的是这一版动效。
 */

/** 时长、曲线取全局的那几档（index.css 的 --dur-*、--ease-*，docs/rules/08-motion.md §3）；WAAPI 要字面值，现读 */
const token = (name: string, fallback: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
const ms = toMs;
/** 打开：--dur-5 + 真实弹簧采样出来的曲线（略冲过一点再回来）；关闭：--dur-4 + 移动的曲线 */
const OPEN_MS = () => ms(token("--dur-5", "480ms"));
const CLOSE_MS = () => ms(token("--dur-4", "340ms"));
const OPEN_EASING = () => token("--ease-spring", "ease-out");
const CLOSE_EASING = () => token("--ease-move", "cubic-bezier(0.32, 0, 0.18, 1)");
/** 客户端窗口的圆角（macOS 窗口的角，测试客户端里用的值） */
const WINDOW_RADIUS = 12;

type Job = { kind: "open" | "close"; morph: Morph } | { kind: "clear" };

/** 画完两帧再接着做：刚改的样子已经真的上了屏幕 */
const afterPaint = (fn: () => void) => requestAnimationFrame(() => requestAnimationFrame(fn));

/** 解码好、画上画布（画布按图的像素定大小，CSS 撑满），画完释放位图；解不了就留空画布 */
async function paintSnapshot(canvas: HTMLCanvasElement, url: string): Promise<void> {
  const blob = dataUrlToBlob(url);
  if (!blob) return;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return;
  }
  try {
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
  } finally {
    bitmap.close();
  }
}

/** 画布的像素还回去 */
function releaseSnapshot(canvas: HTMLCanvasElement | null): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

/** 动画期间逐帧记间隔，播完交给主进程打成 FRAMES */
function measure(label: string, duration: number): void {
  const start = performance.now();
  const meter = new FrameMeter(label, start);
  const loop = (now: number) => {
    meter.tick(now);
    if (now - start < duration) requestAnimationFrame(loop);
    else reportFrames(meter.finish());
  };
  requestAnimationFrame(loop);
}

/** 第一次打开还没有关窗时的画面：画一副同色的骨架（顶部栏、菜单、面板） */
function Skeleton({ settings }: { settings: Settings }) {
  const menu = settings.menu.mode === "full" ? settings.menu.width : settings.menu.mode === "icons" ? 52 : 0;
  return (
    <div className="flex size-full flex-col [background:var(--app-bg)]">
      <div className="h-11 shrink-0 bg-background shadow-[inset_0_-1px_0_var(--border)]" />
      <div className="flex min-h-0 flex-1 gap-px">
        {menu > 0 ? <div className="h-full bg-sidebar" style={{ width: menu }} /> : null}
        <div className="h-full flex-1 bg-background [background-image:var(--panel-glow)]" />
      </div>
    </div>
  );
}

/**
 * 舞台摆到窗口的最终位置，返回「缩成岛」时的 transform。
 * 四个角都用窗口的圆角：缩到岛那么大时角也跟着变小，那时真的岛正好盖在它上面（岛窗口在舞台之上），看不出来。
 * （测试客户端按缩放比例反推下面两个角，满尺寸时下沿成了一个大碗，2026-12-01 截图看出来的，改掉。）
 */
function prepare(stage: HTMLElement, blob: HTMLElement, { island, target }: Morph): string {
  const sx = island.width / target.width;
  const sy = island.height / target.height;
  Object.assign(stage.style, {
    left: `${target.x}px`,
    top: `${target.y}px`,
    width: `${target.width}px`,
    height: `${target.height}px`,
  });
  blob.style.borderRadius = `${WINDOW_RADIUS}px`;
  return `translate(${island.x - target.x}px, ${island.y - target.y}px) scale(${sx}, ${sy})`;
}

export function StageApp({ initial }: { initial: Settings }) {
  const { settings } = useSettings(initial);
  useLook(settings);
  const [job, setJob] = useState<Job | undefined>(undefined);
  const stageRef = useRef<HTMLDivElement>(null);
  const blobRef = useRef<HTMLDivElement>(null);
  const fakeRef = useRef<HTMLDivElement>(null);
  const shotRef = useRef<HTMLCanvasElement>(null);

  useEvents({
    openSettings() {},
    closeSettings() {},
    resetDock() {},
    stage(type, payload) {
      if (type === "stage.clear") return setJob({ kind: "clear" });
      const morph = readMorph(payload, Date.now());
      if (morph) setJob({ kind: type === "stage.open" ? "open" : "close", morph });
    },
  });

  // 内容（画面或骨架）画上去之后再动：layout effect 里 DOM 已经是这一次的了
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const blob = blobRef.current;
    const fake = fakeRef.current;
    if (!job || !stage || !blob || !fake) return;
    for (const el of [stage, fake]) for (const a of el.getAnimations()) a.cancel();
    if (job.kind === "clear") {
      stage.hidden = true;
      releaseSnapshot(shotRef.current);
      afterPaint(() => reportStep("cleared"));
      return;
    }
    const shrunk = prepare(stage, blob, job.morph);
    const still = reducedMotion();
    // 画面（上次关窗时的）先解码、画好再动：边动边解码会卡出一百多毫秒的长帧（自查量到过）
    const canvas = shotRef.current;
    const decoded = canvas && job.morph.snapshot ? paintSnapshot(canvas, job.morph.snapshot) : Promise.resolve();
    if (job.kind === "open") {
      stage.style.transform = still ? "none" : shrunk;
      fake.style.opacity = still ? "1" : "0";
      stage.hidden = false;
      if (still) {
        afterPaint(() => reportStep("opened"));
        return;
      }
      void decoded.then(() =>
        afterPaint(() => {
          measure("client-open", OPEN_MS());
          const grow = stage.animate([{ transform: shrunk }, { transform: "none" }], {
            duration: OPEN_MS(),
            easing: OPEN_EASING(),
            fill: "forwards",
          });
          fake.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: DUR[2],
            delay: 85,
            easing: "ease-out",
            fill: "forwards",
          });
          grow.finished.then(
            () => reportStep("opened"),
            () => {},
          );
        }),
      );
      return;
    }
    // 关：先把真窗口的画面垫在真窗口的位置上、解码好，再让主进程藏起真窗口，连着画面缩回岛
    stage.style.transform = "none";
    fake.style.opacity = "1";
    stage.hidden = false;
    if (still) {
      reportStep("closeReady");
      reportStep("closed");
      return;
    }
    void decoded.then(() =>
      afterPaint(() => {
        reportStep("closeReady");
        // 等真窗口真的藏起来再缩，免得两份画面叠着
        setTimeout(() => {
          measure("client-close", CLOSE_MS());
          const shrink = stage.animate([{ transform: "none" }, { transform: shrunk }], {
            duration: CLOSE_MS(),
            easing: CLOSE_EASING(),
            fill: "forwards",
          });
          fake.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: DUR[2],
            delay: 45,
            easing: "ease-in",
            fill: "forwards",
          });
          shrink.finished.then(
            () => reportStep("closed"),
            () => {},
          );
        }, 36);
      }),
    );
  }, [job]);

  const snapshot = job && job.kind !== "clear" ? job.morph.snapshot : null;
  const style: CSSProperties = { transformOrigin: "0 0" };
  return (
    <div ref={stageRef} hidden className="absolute" style={style}>
      <div ref={blobRef} className="absolute inset-0 overflow-hidden bg-notch">
        <div ref={fakeRef} className="absolute inset-0">
          {snapshot ? <canvas ref={shotRef} className="block size-full" /> : <Skeleton settings={settings} />}
        </div>
      </div>
    </div>
  );
}
