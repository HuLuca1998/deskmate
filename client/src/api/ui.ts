import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { request } from "../lib/http.ts";

const readEditing = (raw: unknown) =>
  typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).editing === true;

/** 首页（和灵动岛）是不是在编辑：状态在主进程，几个窗口共用 */
export async function getEditing(): Promise<boolean> {
  return readEditing(await request(ROUTES.uiGetEditing));
}

export async function setEditing(editing: boolean): Promise<boolean> {
  return readEditing(await request(ROUTES.uiSetEditing, { body: { editing } }));
}

/** 打开客户端的设置对话框，可选直接停在某个分类或插件子菜单 */
export async function openSettings(tab?: string): Promise<void> {
  await request(ROUTES.uiOpenSettings, { body: tab ? { tab } : {} });
}
