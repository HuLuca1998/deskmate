import { ROUTES } from "../../contract/api/routes.ts";
import type { Router } from "../../http/router.ts";
import { discordApi } from "./api.ts";
import type { DiscordService } from "./service.ts";

export function mountDiscord(router: Router, service: DiscordService): void {
  const api = discordApi(service);
  router.add(ROUTES.discordGet, api.getState);
  router.add(ROUTES.discordUpdate, api.updateSettings);
}
