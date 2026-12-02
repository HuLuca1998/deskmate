import type { Handler } from "../../http/router.ts";
import type { DiscordService } from "./service.ts";

export const discordApi = (service: DiscordService) => ({
  getState: (() => service.state()) satisfies Handler,
  updateSettings: (({ body }) => service.patch(body)) satisfies Handler,
});
