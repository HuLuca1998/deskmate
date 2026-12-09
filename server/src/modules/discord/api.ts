import type { Handler } from "../../http/router.ts";
import type { DiscordService } from "./service.ts";

export const discordApi = (service: DiscordService) => ({
  discordGet: (() => service.state()) satisfies Handler,
  discordUpdate: (({ body }) => service.patch(body)) satisfies Handler,
});
