import type { ReactNode } from "react";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import type { UpdateState } from "../../../../server/src/contract/update-state.ts";
import type { IconName } from "../icons/icon-paths.ts";

/**
 * 设置的分类和每一项。每一项是一份数据（名字、说明、怎么画控件），
 * 这样搜索能跨全部分类筛，切换分类只换右边的内容（docs/rules/06-ui.md §5）。
 * 只放「定一次、很少再动」的东西。
 */
/** 设置里「关于与更新」用的：主进程的更新状态，和能叫它做的几件事 */
export interface UpdateControls {
  state: UpdateState | undefined;
  check(): void;
  apply(): void;
  pause(): void;
  discard(): void;
}

export interface SettingsEnv {
  settings: Settings;
  patch(patch: unknown): void;
  resetDock(): void;
  /** 关于与更新；还没取到时是 undefined */
  update?: UpdateControls;
}

export interface SettingItem {
  id: string;
  name: string;
  note: string;
  /** 控件大，另起一行占满 */
  block?: boolean;
  /** 不给就总是显示；给了按当前设置决定显不显示 */
  visible?(env: SettingsEnv): boolean;
  control(env: SettingsEnv): ReactNode;
}

export interface SettingsSection {
  id: string;
  title: string;
  icon: IconName;
  items: readonly SettingItem[];
}

/** 一项在不在搜索结果里：名字或说明里有这个词（不分大小写） */
export function matches(item: SettingItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${item.name} ${item.note}`.toLowerCase().includes(q);
}
