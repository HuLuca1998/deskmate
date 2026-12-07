import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type IslandLayout, readIslandLayout } from "../../../server/src/contract/island.ts";
import { request } from "../lib/http.ts";

/** 灵动岛的接口：摆法（窗口里岛在哪、多大）、报鼠标进出、打开客户端 */
export async function getIslandLayout(): Promise<IslandLayout> {
  const layout = readIslandLayout(await request(ROUTES.islandGetLayout));
  if (!layout) throw new Error("island layout is malformed");
  return layout;
}

export async function reportHover(inside: boolean): Promise<void> {
  await request(ROUTES.islandReportHover, { body: { inside } });
}

export async function openClient(): Promise<void> {
  await request(ROUTES.islandOpenClient);
}

/** ⌘W 关到只剩最后一个面板：收回岛上（页面自己 window.close() 会把窗口销毁掉，不能用） */
export async function closeClient(): Promise<void> {
  await request(ROUTES.islandCloseClient);
}

/** 岛上的按钮：客户端藏着就打开，在最前面就收回岛上 */
export async function toggleClient(): Promise<void> {
  await request(ROUTES.islandToggleClient);
}
