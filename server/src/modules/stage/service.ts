import type { Rect } from "../../contract/island.ts";
import {
  containsRect,
  type StageStep,
  stageArea,
  toLocal,
} from "../../contract/stage.ts";
import type { EventHub } from "../../http/events-hub.ts";

/** 客户端窗口要做的几件事（windows/ 里交进来，service 不碰 Electron） */
export interface ClientOps {
  /** 看得见（没藏、没最小化） */
  isShown(): boolean;
  isFocused(): boolean;
  bounds(): Rect;
  /** 摆到这里、显示并拿到焦点 */
  show(bounds: Rect): void;
  hide(): void;
  focus(): void;
  /** 当前画面，JPEG 的 data URL；拿不到是 null */
  capture(): Promise<string | null>;
  /** 窗口关久了已经销毁（adr-035 §5.4）：开之前要先重建 */
  missing?(): boolean;
  /** 重建窗口，等页面画好第一帧 */
  prepare?(): Promise<void>;
}

export interface StageOps {
  /** 舞台最大能盖多大（主屏） */
  bounds(): Rect;
  /** 摆到 area（屏幕坐标，只盖这次形变用得到的那块）再露出来 */
  show(area: Rect): void;
  hide(): void;
}

type State = "open" | "closed" | "opening" | "closing";

/** 舞台的看门狗：动画卡住、消息丢了，到时间直接跳到终态（05-electron §2） */
export const STAGE_WATCHDOG_MS = 2_500;
/** 真窗口露出来后等它画好第一帧，再撤掉舞台上的假窗口 */
const SETTLE_MS = 55;

/**
 * 客户端的开和关（product.md 第 22、63 条）：岛上的按钮、程序坞图标、红绿灯的关闭都走这里。
 * 开：舞台上从岛的位置长出客户端，长好了再露出真窗口；关：先把真窗口的画面贴到舞台上、藏起真窗口，再缩回岛。
 * 窗口不在主屏（舞台画不到）、或系统开了减少动态效果（页面那边直接报完成），就直接显示、隐藏。
 */
export class ClientMotion {
  private state: State;
  private target: Rect | undefined;
  /** 上次关的时候的画面：下次开的时候先拿它垫着，长出来就是关之前的样子 */
  private lastShot: string | null = null;
  /** 正在重建客户端窗口 */
  private preparing = false;
  private watchdog: ReturnType<typeof setTimeout> | undefined;
  private readonly events: EventHub;
  private readonly deps: {
    client: ClientOps;
    stage: StageOps;
    /** 岛收起时在屏幕上的位置 */
    island(): Rect;
    /** 灵动岛当前是否可见；不可见时直接显示/隐藏主窗，不播缩回岛的动画 */
    islandVisible?(): boolean;
    /** 客户端打开/关闭完成时通知外层（用于同步 macOS 程序坞 Dock 图标显隐，product.md 第 86 条） */
    onVisibilityChange?(open: boolean): void;
    log?(line: string): void;
  };

  constructor(
    events: EventHub,
    deps: ClientMotion["deps"],
    initial: "open" | "closed",
  ) {
    this.events = events;
    this.deps = deps;
    this.state = initial;
  }

  get current(): State {
    return this.state;
  }

  /** 岛上的按钮：藏着就开；在最前面就收回岛上；开着但被别的窗口挡着就叫到前面 */
  toggle(): State {
    const { client } = this.deps;
    if (this.state === "open" && client.isShown()) {
      if (client.isFocused()) void this.close();
      else client.focus();
    } else {
      this.open();
    }
    return this.state;
  }

  open(): void {
    const { client, stage } = this.deps;
    // 窗口关久了销毁了：先重建、等它画好，再从岛上长出来（重建期间再点不重复建）
    if (this.state === "closed" && client.missing?.() && client.prepare) {
      if (this.preparing) return;
      this.preparing = true;
      void client
        .prepare()
        .catch((err: unknown) =>
          this.deps.log?.(`client prepare failed: ${String(err)}`),
        )
        .finally(() => {
          this.preparing = false;
          if (!client.missing?.()) this.open();
        });
      return;
    }
    if (this.state === "open") {
      // 记的是开着，其实被藏了（比如 ⌘H）：直接叫出来
      this.deps.onVisibilityChange?.(true);
      client.show(client.bounds());
      return;
    }
    if (this.state !== "closed") return;
    const target = this.target ?? client.bounds();
    const useIsland = this.deps.islandVisible
      ? this.deps.islandVisible()
      : true;
    this.deps.onVisibilityChange?.(true);
    if (!useIsland || !containsRect(stage.bounds(), target)) {
      client.show(target);
      this.state = "open";
      return;
    }
    this.state = "opening";
    this.target = target;
    const area = this.area(target);
    this.showStage(area);
    this.events.publish("stage.open", this.morph(target, this.lastShot, area));
  }

  async close(): Promise<void> {
    const { client, stage } = this.deps;
    if (this.state !== "open") return;
    const bounds = client.bounds();
    this.target = bounds;
    const useIsland = this.deps.islandVisible
      ? this.deps.islandVisible()
      : true;
    if (
      !useIsland ||
      !client.isShown() ||
      !containsRect(stage.bounds(), bounds)
    ) {
      client.hide();
      this.state = "closed";
      this.deps.onVisibilityChange?.(false);
      return;
    }
    this.state = "closing";
    const shot = await client.capture().catch(() => null);
    this.lastShot = shot;
    if (this.state !== "closing") return;
    const area = this.area(bounds);
    this.showStage(area);
    this.events.publish("stage.close", this.morph(bounds, shot, area));
  }

  /** 舞台页面报回来走完了哪一步 */
  step(step: StageStep): void {
    const { client } = this.deps;
    if (step === "opened" && this.state === "opening" && this.target) {
      client.show(this.target);
      this.state = "open";
      // 真窗口画出第一帧再撤假窗口，不露底
      setTimeout(() => this.events.publish("stage.clear"), SETTLE_MS);
    } else if (step === "closeReady" && this.state === "closing") {
      client.hide();
    } else if (step === "closed" && this.state === "closing") {
      this.state = "closed";
      this.deps.onVisibilityChange?.(false);
      this.events.publish("stage.clear");
    } else if (
      step === "cleared" &&
      (this.state === "open" || this.state === "closed")
    ) {
      // 舞台已经清空并画过一帧，这时藏窗口，下次显示不会闪出旧画面
      this.hideStage();
    }
  }

  /** 退出时：别让看门狗在退出途中再动窗口 */
  stop(): void {
    clearTimeout(this.watchdog);
  }

  /** 这次形变舞台要盖的那块：岛和客户端的并集（contract/stage.ts 的 stageArea） */
  private area(target: Rect): Rect {
    return stageArea(this.deps.island(), target, this.deps.stage.bounds());
  }

  /** 形变的坐标都换成舞台窗口自己的（原点是这次盖的那块的左上角） */
  private morph(target: Rect, snapshot: string | null, area: Rect) {
    return {
      island: toLocal(this.deps.island(), area),
      target: toLocal(target, area),
      snapshot,
      issuedAt: Date.now(),
    };
  }

  private showStage(area: Rect): void {
    this.deps.stage.show(area);
    clearTimeout(this.watchdog);
    this.watchdog = setTimeout(() => this.settle(), STAGE_WATCHDOG_MS);
  }

  private hideStage(): void {
    clearTimeout(this.watchdog);
    this.watchdog = undefined;
    this.deps.stage.hide();
  }

  /** 看门狗：动画没按时走完，直接跳到终态、收起舞台 */
  private settle(): void {
    this.deps.log?.(`WATCHDOG stage timed out in state ${this.state}`);
    if (this.state === "opening" && this.target) {
      this.deps.client.show(this.target);
      this.state = "open";
      this.deps.onVisibilityChange?.(true);
    } else if (this.state === "closing") {
      this.deps.client.hide();
      this.state = "closed";
      this.deps.onVisibilityChange?.(false);
    }
    this.events.publish("stage.clear");
    this.hideStage();
  }
}

/** 岛和 ⌘W 叫客户端开、切、收的三个口子；motion 建得比岛晚，所以每次现取 */
export function clientControls(motion: () => ClientMotion | undefined): {
  openClient(): void;
  toggleClient(): void;
  closeClient(): void;
} {
  return {
    openClient: () => motion()?.open(),
    toggleClient: () => void motion()?.toggle(),
    closeClient: () => void motion()?.close(),
  };
}
