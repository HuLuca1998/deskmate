import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { MediaState } from "../../../server/src/contract/media.ts";
import { controlMedia, getNowPlaying } from "../api/media.ts";
import { qk } from "../lib/query-keys.ts";
import { mediaFeed } from "../widgets/system/media-feed.ts";

/**
 * 正在播放：取一次（带封面），之后靠推送 media.changed 写缓存（widgets/system/media-feed.ts 的 applyMediaEvent）；
 * 缓存同步给系统的「正在播放」组件，组件上的按钮经这里调 controlMedia。
 * 由 useEvents 调：每个收推送的窗口（客户端、灵动岛、组件库、固定的小窗口）都画得出这个组件。
 * 控制失败（读不到、播放器不理）不弹提示：组件已经画成置灰的样子，弹了只是打扰。
 */
/** 读正在播放（与 useMediaFeed 共用同一份缓存，设置里的 Discord 预览卡用） */
export function useMedia(): MediaState {
  const { data } = useQuery({ queryKey: qk.media, queryFn: getNowPlaying, staleTime: Number.POSITIVE_INFINITY });
  return data ?? { available: false, nowPlaying: null };
}

export function useMediaFeed(): void {
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: qk.media, queryFn: getNowPlaying, staleTime: Number.POSITIVE_INFINITY });
  useEffect(() => {
    if (data) mediaFeed.set(data);
  }, [data]);
  useEffect(() => {
    mediaFeed.setController((command) => {
      controlMedia({ action: command }).then(
        (state) => {
          // 回的这份不带封面：同一首歌的封面留着
          const old = queryClient.getQueryData<MediaState>(qk.media);
          const art = old?.nowPlaying?.trackKey === state.nowPlaying?.trackKey ? old?.nowPlaying?.artwork : undefined;
          queryClient.setQueryData(
            qk.media,
            state.nowPlaying && art ? { ...state, nowPlaying: { ...state.nowPlaying, artwork: art } } : state,
          );
        },
        () => {
          // 见上：读不到时组件已经置灰，不弹提示
        },
      );
    });
    return () => mediaFeed.setController(undefined);
  }, [queryClient]);
}
