import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type DiscordState, readDiscordState } from "../../../server/src/contract/discord.ts";
import { request } from "../lib/http.ts";

export async function getDiscordState(): Promise<DiscordState | undefined> {
  return readDiscordState(await request(ROUTES.discordGet));
}

export async function updateDiscordSettings(patch: unknown): Promise<DiscordState | undefined> {
  return readDiscordState(await request(ROUTES.discordUpdate, { body: patch }));
}
