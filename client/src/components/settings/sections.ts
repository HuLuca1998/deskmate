import type { ReactNode } from "react";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import type { Scheme } from "../../../../server/src/contract/theme/themes.ts";
import type { UpdateState } from "../../../../server/src/contract/update-state.ts";
import type { Translate } from "../../i18n/use-t.ts";

/**
 * 设置的分类和每一项。每一项是一份数据（名字、说明的词条键、怎么画控件），
 * 这样搜索能跨全部分类和所有插件子菜单筛，切换分类只换右边的内容（docs/rules/06-ui.md §5）。
 * 只放「定一次、很少再动」的东西。
 */

/** 「插件市场」分类的 id：外壳要跳过去（没有插件能打开某样东西时），又不想为这个 id 把整页设置拉进首屏 */
export const MARKET_TAB = "market";

/** 「服务」分类的 id：查看本体、agent、MCP 与插件后台的运行状态 */
export const SERVICES_TAB = "services";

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
  /** 回一个撤销，没动成时 undefined */
  resetDock(): (() => void) | undefined;
  /** 现在实际是深还是浅（跟随系统时由系统定）：自定义方案改的是这一套的底色 */
  scheme: Scheme;
  /** 关于与更新；还没取到时是 undefined */
  update?: UpdateControls;
  /** 跳到另一个分类或插件子菜单（比如从「插件」列表点进某个插件、或从插件详情跳到 MCP 分类） */
  openTab?(tab: string): void;
}

export interface SettingItem {
  id: string;
  /** 名字的词条键 */
  name: string;
  /** 说明的词条键；不给时不留空行 */
  note?: string;
  noteParams?: Record<string, unknown>;
  /** 额外的搜索词条键（比如插件名，搜插件名时能搜出它里面的每一项设置） */
  searchExtra?: string;
  /** 组小标题的词条键：同一页里按组分块显示 */
  group?: string;
  /** 控件大，另起一行占满 */
  block?: boolean;
  /** 独立卡片块：不重复画左边的 name/note，只画控件本身（name/note 仍参与搜索） */
  bare?: boolean;
  /** bare 的项也画行与行之间的细线（和普通的一行一样的留白） */
  divided?: boolean;
  /** 不给就总是显示；给了按当前设置决定显不显示 */
  visible?(env: SettingsEnv): boolean;
  control(env: SettingsEnv): ReactNode;
}

export interface SettingsSection {
  id: string;
  /** 分类名的词条键 */
  title: string;
  /** 分类抬头下的一句说明（比如单个插件的简介） */
  subtitle?: string;
  icon: ReactNode;
  /** 左侧菜单右端的小标记（数量、状态圆点） */
  badge?: ReactNode;
  items: readonly SettingItem[];
  /** 子菜单（比如「插件」下每个已装插件单独占一个子菜单，product.md 第 69 条） */
  children?: readonly SettingsSection[];
}

export interface SectionEntry {
  section: SettingsSection;
  parent?: SettingsSection;
}

/** 摊平分类树：每个顶层分类后面紧跟着它的子菜单 */
export function flattenSections(sections: readonly SettingsSection[]): SectionEntry[] {
  const out: SectionEntry[] = [];
  for (const section of sections) {
    out.push({ section });
    for (const child of section.children ?? []) out.push({ section: child, parent: section });
  }
  return out;
}

/** 按 id 找到分类或子菜单 */
export function findSection(sections: readonly SettingsSection[], id: string): SectionEntry | undefined {
  return flattenSections(sections).find((entry) => entry.section.id === id);
}

/**
 * 当前停着的 tab 找不到了（比如正在看某个插件的子菜单时把它卸载了）：
 * 插件子菜单退回「插件」总览，其余退回第一个分类。
 */
export function resolveSection(sections: readonly SettingsSection[], tab: string): SectionEntry | undefined {
  const exact = findSection(sections, tab);
  if (exact) return exact;
  if (tab.startsWith("plugin:")) {
    const plugins = findSection(sections, "plugins");
    if (plugins) return plugins;
  }
  const first = sections[0];
  return first ? { section: first } : undefined;
}

/** 一项在不在搜索结果里：翻译后的名字、说明或附加词里有这个词（不分大小写） */
export function matches(item: SettingItem, query: string, t: Translate): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const parts = [t(item.name)];
  if (item.note) parts.push(t(item.note, item.noteParams));
  if (item.searchExtra) parts.push(t(item.searchExtra));
  return parts.join(" ").toLowerCase().includes(q);
}

/** 跨全部分类和所有子菜单搜索 */
export function searchSections(
  sections: readonly SettingsSection[],
  query: string,
  env: SettingsEnv,
  t: Translate,
): Array<SectionEntry & { items: SettingItem[] }> {
  if (!query.trim()) return [];
  return flattenSections(sections)
    .map((entry) => ({
      ...entry,
      items: entry.section.items.filter((i) => (i.visible ? i.visible(env) : true)).filter((i) => matches(i, query, t)),
    }))
    .filter((r) => r.items.length > 0);
}
