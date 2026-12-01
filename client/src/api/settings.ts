import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { readSettings, type Settings } from "../../../server/src/contract/settings.ts";
import { request } from "../lib/http.ts";

/** 设置模块的接口：server 回的整份设置为准，过一遍 readSettings */
export async function getSettings(): Promise<Settings> {
  return readSettings(await request(ROUTES.settingsGet));
}

export async function updateSettings(patch: unknown): Promise<Settings> {
  return readSettings(await request(ROUTES.settingsUpdate, { body: patch }));
}
