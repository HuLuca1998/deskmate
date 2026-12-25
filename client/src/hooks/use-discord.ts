import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import {
  DEFAULT_DISCORD_SETTINGS,
  type DiscordState,
  patchDiscordSettings,
} from "../../../server/src/contract/discord.ts";
import { getDiscordState, updateDiscordSettings } from "../api/discord.ts";
import { qk } from "../lib/query-keys.ts";

const FALLBACK: DiscordState = {
  settings: DEFAULT_DISCORD_SETTINGS,
  status: { connected: false, connecting: false, active: false, user: null },
};

/** Discord「正在收听」同步状态与设置：乐观更新，以主进程回执和推送为准 */
export function useDiscord() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: qk.discord,
    queryFn: getDiscordState,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const state = data ?? FALLBACK;
  const patch = useCallback(
    (delta: unknown) => {
      queryClient.setQueryData<DiscordState | undefined>(qk.discord, (old) => {
        const base = old ?? FALLBACK;
        return { ...base, settings: patchDiscordSettings(base.settings, delta) };
      });
      updateDiscordSettings(delta).then(
        (saved) => {
          if (saved) queryClient.setQueryData(qk.discord, saved);
        },
        () => void queryClient.invalidateQueries({ queryKey: qk.discord }),
      );
    },
    [queryClient],
  );
  return { state, patch };
}
