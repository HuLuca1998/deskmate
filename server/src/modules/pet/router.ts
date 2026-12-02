import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { ROUTES } from "../../contract/api/routes.ts";
import { readPetActionTarget } from "../../contract/pet.ts";
import { PLUGIN_ID } from "../../contract/plugins/manifest.ts";
import type { Router } from "../../http/router.ts";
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

/** 灵动岛宠物联动模块路由（docs/adr-013） */
export function mountPet(router: Router, pet: PetService): void {
  router.add(ROUTES.petGetState, () => pet.getState());
  router.add(ROUTES.petGetLinkage, (ctx) =>
    pet.getLinkage(pluginId(ctx.query.get("plugin"))),
  );
  router.add(ROUTES.petUpdateLinkage, (ctx) => {
    const r = record(ctx.body);
    if (!r) throw new ApiError(ERRORS.invalid, { field: "body" });
    return pet.updateLinkage(pluginId(r.plugin), r);
  });
  router.add(ROUTES.petTriggerAction, (ctx) => {
    const r = record(ctx.body);
    const action = r ? readPetActionTarget(r) : undefined;
    if (!r || !action) throw new ApiError(ERRORS.invalid, { field: "action" });
    pet.triggerAction(pluginId(r.plugin), action);
    return null;
  });
}
