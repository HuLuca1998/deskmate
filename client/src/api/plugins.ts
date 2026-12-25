import { ERRORS } from "../../../server/src/contract/api/errors.ts";
import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  type PluginInfo,
  readDesktopCards,
  readDesktopExpanded,
  readPluginList,
  readStagedPlugin,
  type StagedPlugin,
} from "../../../server/src/contract/plugins/info.ts";
import type { SettingsValue } from "../../../server/src/contract/plugins/settings-fields.ts";
import { type PluginUpdateCheck, readPluginUpdates } from "../../../server/src/contract/plugins/updates.ts";
import { ApiError, request } from "../lib/http.ts";
import { type PluginSettings, readPluginSettings } from "../plugins/plugin-settings.ts";

export type { PluginSettings };

/**
 * 外来插件的接口（docs/adr-009-外来插件与热安装.md §4）：回的都过一遍 contract 的 read*，
 * 清单是外人写的，server 规整过也不信（硬规矩 4）。
 */

/** 回复外形不对：当成 server 出错，交给 useAction 统一提示 */
const broken = () => new ApiError(ERRORS.internal.code, ERRORS.internal.key);

function readStaged(raw: unknown): StagedPlugin {
  const staged = readStagedPlugin(raw);
  if (!staged) throw broken();
  return staged;
}

/** 要拉远端仓库的那几个接口：服务那边给 git 的时间是两分钟，界面等得比它稍久。默认的 15 秒会在服务还没干完时先报「超时」 */
const SLOW_MS = 130_000;

export async function listPlugins(): Promise<PluginInfo[]> {
  return readPluginList(await request(ROUTES.pluginsList));
}

/** 已装插件有没有新版本：宿主只问远端最新提交，不下载（product.md 第 103 条） */
export async function checkPluginUpdates(): Promise<PluginUpdateCheck[]> {
  return readPluginUpdates(await request(ROUTES.pluginsListUpdates, { timeoutMs: SLOW_MS }));
}

/** 拉下来检查，还没装：主人看过名字、来源、提交号、权限，点头了再拿 token 去装 */
export async function inspectPlugin(source: string, ref?: string): Promise<StagedPlugin> {
  return readStaged(
    await request(ROUTES.pluginsInspect, { body: { source, ...(ref ? { ref } : {}) }, timeoutMs: SLOW_MS }),
  );
}

export async function installPlugin(token: string): Promise<PluginInfo[]> {
  return readPluginList(await request(ROUTES.pluginsInstall, { body: { token }, timeoutMs: SLOW_MS }));
}

/** 更新：按装的时候的来源再拉一次，回检查结果（带多要的权限）；主人点头了照样走 installPlugin */
export async function upgradePlugin(id: string): Promise<StagedPlugin> {
  return readStaged(await request(ROUTES.pluginsUpgrade, { body: { id }, timeoutMs: SLOW_MS }));
}

export async function setPluginEnabled(id: string, enabled: boolean): Promise<PluginInfo[]> {
  return readPluginList(await request(ROUTES.pluginsUpdate, { body: { id, enabled } }));
}

export async function deletePlugin(id: string, keepData: boolean): Promise<PluginInfo[]> {
  return readPluginList(await request(ROUTES.pluginsDelete, { body: { id, keepData } }));
}

export async function getPluginSettings(id: string): Promise<PluginSettings> {
  return readPluginSettings(await request(ROUTES.pluginsGetSettings, { query: { id } }));
}

export async function updatePluginSettings(id: string, values: Record<string, SettingsValue>): Promise<PluginSettings> {
  return readPluginSettings(await request(ROUTES.pluginsUpdateSettings, { body: { id, values } }));
}

/**
 * 插件组件现在的样子：「插件.组件」→ 原样的对象。这里只查外形（是对象），
 * 画之前按样式的种类逐项查（widgets/read-view.ts）。
 */
export async function listWidgetViews(): Promise<Record<string, unknown>> {
  const raw = await request(ROUTES.pluginsListWidgetViews);
  const views = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).views : undefined;
  if (typeof views !== "object" || views === null || Array.isArray(views)) return {};
  return { ...(views as Record<string, unknown>) };
}

export interface DesktopCardState {
  cards: string[];
  expanded: string[];
}

const readDesktopState = (raw: unknown): DesktopCardState => ({
  cards: readDesktopCards(raw),
  expanded: readDesktopExpanded(raw),
});

/** 开着的桌面卡片和当前切到大尺寸的卡片 */
export async function listDesktopState(): Promise<DesktopCardState> {
  return readDesktopState(await request(ROUTES.pluginsListDesktop));
}

/** 开一张桌面卡片（已经开着的叫到前面） */
export async function openDesktopCard(id: string, card: string): Promise<DesktopCardState> {
  return readDesktopState(await request(ROUTES.pluginsOpenDesktop, { body: { id, card } }));
}

export async function closeDesktopCard(id: string, card: string): Promise<DesktopCardState> {
  return readDesktopState(await request(ROUTES.pluginsCloseDesktop, { body: { id, card } }));
}

/** 切桌面卡片的小卡片 / 大窗口（product.md 第 70 条） */
export async function resizeDesktopCard(id: string, card: string, expanded: boolean): Promise<DesktopCardState> {
  return readDesktopState(await request(ROUTES.pluginsResizeDesktop, { body: { id, card, expanded } }));
}

/** 重启已开启的插件后台。 */
export async function restartPlugin(id: string): Promise<PluginInfo[]> {
  return readPluginList(await request(ROUTES.pluginsRestart, { body: { id } }));
}
