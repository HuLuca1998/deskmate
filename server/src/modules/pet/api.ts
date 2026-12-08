import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { readPetActionTarget } from "../../contract/pet.ts";
import { PLUGIN_ID } from "../../contract/plugins/manifest.ts";
import type { Handler } from "../../http/router.ts";
import type { PetService } from "./service.ts";

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function pluginId(raw: unknown): string {
  if (typeof raw !== "string" || !PLUGIN_ID.test(raw)) {
    throw new ApiError(ERRORS.invalid, { field: "plugin" });
  }
  return raw;
}

/** 灵动岛宠物联动的收发（docs/adr-013）：键就是路由表里的名字 */
export const petApi = (pet: PetService) => ({
  petGetState: (() => pet.getState()) satisfies Handler,
  petGetLinkage: ((ctx) =>
    pet.getLinkage(pluginId(ctx.query.get("plugin")))) satisfies Handler,
  petUpdateLinkage: ((ctx) => {
    const r = record(ctx.body);
    if (!r) throw new ApiError(ERRORS.invalid, { field: "body" });
    return pet.updateLinkage(pluginId(r.plugin), r);
  }) satisfies Handler,
  petTriggerAction: ((ctx) => {
    const r = record(ctx.body);
    const action = r ? readPetActionTarget(r) : undefined;
    if (!r || !action) throw new ApiError(ERRORS.invalid, { field: "action" });
    pet.triggerAction(pluginId(r.plugin), action);
    return null;
  }) satisfies Handler,
});
