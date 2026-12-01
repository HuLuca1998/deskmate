import type { ReactNode } from "react";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import type { Scheme } from "../../../../server/src/contract/theme/themes.ts";
import type { UpdateState } from "../../../../server/src/contract/update-state.ts";
import type { Translate } from "../../i18n/use-t.ts";

/**
 * 设置的分类和每一项。每一项是一份数据（名字、说明的词条键、怎么画控件），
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
  /** 现在实际是深还是浅（跟随系统时由系统定）：自定义方案改的是这一套的底色 */
  scheme: Scheme;
  /** 关于与更新；还没取到时是 undefined */
  update?: UpdateControls;
}

export interface SettingItem {
  id: string;
  /** 名字的词条键 */
  name: string;
  /** 说明的词条键 */
  note: string;
  noteParams?: Record<string, unknown>;
  /** 控件大，另起一行占满 */
  block?: boolean;
  /** 不给就总是显示；给了按当前设置决定显不显示 */
  visible?(env: SettingsEnv): boolean;
  control(env: SettingsEnv): ReactNode;
}

export interface SettingsSection {
  id: string;
  /** 分类名的词条键 */
  title: string;
  icon: ReactNode;
  items: readonly SettingItem[];
}

/** 一项在不在搜索结果里：翻译后的名字或说明里有这个词（不分大小写） */
export function matches(item: SettingItem, query: string, t: Translate): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return `${t(item.name)} ${t(item.note, item.noteParams)}`.toLowerCase().includes(q);
}
