/**
 * 页面和主进程之间的全部来往。preload 只把这一个对象交给页面（window.deskmate），
 * 不开 nodeIntegration。两头收到的东西都当 unknown，查过才用（docs/rules/05-electron.md §3）。
 *
 * 频道名在 preload 里是写死的字符串（沙箱里的 preload 不能 require 自己的文件），
 * 由 Channel 这个类型保证两边写的是同一套。
 */
export type Channel =
  | "settings:get"
  | "settings:patch"
  | "settings:changed"
  | "dock:get"
  | "dock:save"
  | "diag:frames"
  | "ui:command"
  | "app:info"
  | "update:get"
  | "update:check"
  | "update:apply"
  | "update:pause"
  | "update:discard"
  | "update:changed";

/** 主进程叫页面做的事：菜单里的「设置…」（⌘,）、自查脚本 */
export type UiCommand =
  | { type: "open-settings"; tab?: string }
  | { type: "close-settings" }
  | { type: "reset-dock" };

/** 一段动画每一帧的耗时（docs/rules/08-motion.md §2），页面量完交给主进程打出来 */
export interface FrameStats {
  label: string;
  frames: number;
  medianMs: number;
  maxMs: number;
  slowFrames: number;
  /** 从动作到第一帧等了多久 */
  waitMs: number;
}

/** 这台电脑和这一版 app 的基本情况：左下角的主人菜单用 */
export interface AppInfo {
  /** 主人：这台电脑的使用者（macOS 的用户名） */
  owner: string;
  version: string;
}

export interface DeskmateApi {
  /** 主人是谁、app 是哪一版 */
  getAppInfo(): Promise<unknown>;
  /** 现在的设置。主进程的为准 */
  getSettings(): Promise<unknown>;
  /** 改设置：交一份改动，拿回主进程检查、合并、存盘之后的整份设置 */
  patchSettings(patch: unknown): Promise<unknown>;
  /** 设置变了（不管是哪个窗口改的）；返回取消订阅的函数 */
  onSettings(listener: (settings: unknown) => void): () => void;
  /** 上次摆好的版面；没有或读坏了是 null */
  getDock(): Promise<unknown>;
  saveDock(layout: unknown): void;
  reportFrames(stats: FrameStats): void;
  onCommand(listener: (command: unknown) => void): () => void;
  /** 版本与更新（docs/adr-006-版本与更新.md）：每个都回主进程那份最新的状态 */
  update: {
    get(): Promise<unknown>;
    check(): Promise<unknown>;
    apply(): Promise<unknown>;
    pause(): Promise<unknown>;
    discard(): Promise<unknown>;
    onChange(listener: (state: unknown) => void): () => void;
  };
}
