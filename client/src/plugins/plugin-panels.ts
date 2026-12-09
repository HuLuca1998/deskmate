import { type OpenTarget, pickOpener } from "../../../server/src/contract/open.ts";
import { readPanelId } from "../../../server/src/contract/pins.ts";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import type { MenuEntry } from "../../../server/src/contract/plugins/manifest.ts";

/**
 * 插件的菜单项 → dockview 面板（docs/adr-009-外来插件与热安装.md §5）。
 * 面板名要过固定到桌面的格式（contract/pins.ts：小写开头的字母数字，最多 32 个字），
 * 所以不能带冒号、连字符：写成 plugin + 驼峰的插件 id + 驼峰的菜单项 id，太长就截短再补一段摘要。
 */

/** 面板名的前缀：内置面板（home、menu）不用它开头 */
export const PLUGIN_PANEL_PREFIX = "plugin";
const MAX_ID = 32;
/** 截短时留多少个字给可读的部分：前缀 6 + 可读 20 + 摘要 6 = 32 */
const READABLE = 20;

/** 开着的插件的一个菜单项（出错的插件照常留着并带 error，点开看原因和重启按钮） */
export interface PluginPanel {
  /** dockview 面板名 */
  id: string;
  plugin: string;
  menu: MenuEntry;
  /** 插件处于出错态时带上原因和自动重启时间 */
  error?: { reason?: string; retryAt?: number };
}

const camel = (id: string) =>
  id
    .split("-")
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join("");

/** FNV-1a 的 32 位摘要，转成 36 进制补够 6 位：同一对 id 永远得到同一个名字，存下来的版面认得回来 */
function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36).padStart(7, "0").slice(-6);
}

/** 一个插件菜单项的面板名 */
export function pluginPanelId(plugin: string, menu: string): string {
  const readable = `${camel(plugin)}${camel(menu)}`;
  if (PLUGIN_PANEL_PREFIX.length + readable.length <= MAX_ID) return `${PLUGIN_PANEL_PREFIX}${readable}`;
  return `${PLUGIN_PANEL_PREFIX}${readable.slice(0, READABLE)}${digest(`${plugin}/${menu}`)}`;
}

/** 看名字像不像插件的面板（存下来的版面、固定着的小窗口里用；真是不是要对插件列表） */
export function isPluginPanelId(id: string): boolean {
  return id.startsWith(PLUGIN_PANEL_PREFIX) && id.length > PLUGIN_PANEL_PREFIX.length && readPanelId(id) === id;
}

/** 插件开着、没出错，它交的东西才拿出来用 */
export const isLive = (p: PluginInfo) => p.enabled && (p.status === "running" || p.status === "idle");

/** 插件开着但出错了：菜单项留在原处标成出错，点开看原因和重启按钮（product.md 第 101 条） */
export const isErrored = (p: PluginInfo) => p.enabled && p.status === "error";

/**
 * 开着的插件的全部菜单项（含出错中的插件），按插件列表的顺序。
 * 不同的两对 id 驼峰化后撞了名（a-b 的 c 和 a 的 b-c）：先来的留下，后来的不进菜单，免得两个面板抢一个名字。
 */
export function pluginPanels(plugins: readonly PluginInfo[]): PluginPanel[] {
  const out: PluginPanel[] = [];
  for (const p of plugins) {
    if (!isLive(p) && !isErrored(p)) continue;
    const error = isErrored(p)
      ? {
          ...(p.error !== undefined ? { reason: p.error } : {}),
          ...(p.retryAt !== undefined ? { retryAt: p.retryAt } : {}),
        }
      : undefined;
    for (const menu of p.manifest.menu) {
      const id = pluginPanelId(p.manifest.id, menu.id);
      if (!out.some((x) => x.id === id)) out.push({ id, plugin: p.manifest.id, menu, ...(error ? { error } : {}) });
    }
  }
  return out;
}

/** 存下来的版面里的插件面板名：读版面时先放行，插件列表到了再收掉已经没有的 */
export function savedPluginPanels(raw: unknown): string[] {
  const panels = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).panels : undefined;
  if (typeof panels !== "object" || panels === null || Array.isArray(panels)) return [];
  return Object.keys(panels).filter(isPluginPanelId);
}

/**
 * 这个「打开」的目标该进哪个面板（adr-022 §2）：开着的插件里第一个声明了能处理的，它指定的那个菜单页的面板。
 * 没有插件能处理回 undefined。客户端窗口和固定在桌面上的小窗口都用它，认的是同一个面板。
 */
export function openerPanel(plugins: readonly PluginInfo[], target: OpenTarget): string | undefined {
  const opener = pickOpener(
    plugins.filter(isLive).map((p) => p.manifest),
    target,
  );
  return opener ? pluginPanelId(opener.plugin, opener.menu) : undefined;
}
