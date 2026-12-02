import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import {
  EMPTY_PET_PRESENTATION,
  type PetActionTarget,
  type PetLinkagePrefs,
  type PetPresentation,
  readPetLinkage,
  readPetPresentation,
} from "../../../server/src/contract/pet.ts";
import { request } from "../lib/http.ts";

/** 读当前仲裁后的灵动岛宠物展示态 */
export async function getPetState(): Promise<PetPresentation> {
  return readPetPresentation(await request(ROUTES.petGetState)) ?? EMPTY_PET_PRESENTATION;
}

/** 读某个插件的灵动岛宠物联动开关 */
export async function getPetLinkage(plugin: string): Promise<PetLinkagePrefs> {
  const raw = await request(ROUTES.petGetLinkage, { query: { plugin } });
  return readPetLinkage(raw) ?? { enabled: true, events: {} };
}

/** 更新某个插件的灵动岛宠物联动开关（总开关或单项事件开关） */
export async function updatePetLinkage(
  plugin: string,
  patch: { enabled?: boolean; events?: Record<string, boolean> },
): Promise<PetLinkagePrefs> {
  const raw = await request(ROUTES.petUpdateLinkage, { body: { plugin, ...patch } });
  return readPetLinkage(raw) ?? { enabled: true, events: {} };
}

/** 用户点击宠物气泡或决策项时触发目标面板或桌面卡片 */
export async function triggerPetAction(plugin: string, action: PetActionTarget): Promise<void> {
  await request(ROUTES.petTriggerAction, { body: { plugin, ...action } });
}
