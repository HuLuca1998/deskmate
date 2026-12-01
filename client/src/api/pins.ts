import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { readPins } from "../../../server/src/contract/pins.ts";
import { request } from "../lib/http.ts";

/** 固定到桌面的接口：回的都是现在固定着的面板列表，过一遍 readPins */
export async function listPins(): Promise<string[]> {
  return readPins(await request(ROUTES.pinsList));
}

export async function pinPanel(panel: string): Promise<string[]> {
  return readPins(await request(ROUTES.pinsPin, { body: { panel } }));
}

export async function unpinPanel(panel: string): Promise<string[]> {
  return readPins(await request(ROUTES.pinsUnpin, { body: { panel } }));
}
