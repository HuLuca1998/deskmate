import type { QueryClient } from "@tanstack/react-query";
import { type MediaState, readMediaState } from "../../../../server/src/contract/media.ts";
import { qk } from "../../lib/query-keys.ts";

/**
 * 正在播放的数据怎么到系统组件手里（product.md 第 58 条，adr-011）：
 * 接口和推送进 react-query 的缓存（qk.media，hooks/use-media.ts），缓存再同步到这里，
 * 组件（media.ts）的 view() 是同步取值，从这里读。控制播放也从这里转出去（由 hook 接上接口），
 * 这样组件本身不碰网络，node 跑的测试也能直接用它。
 */

/** 没取到之前：当作读不到、没在放 */
const EMPTY: MediaState = { available: false, nowPlaying: null };

export type MediaCommand = "toggle" | "next" | "previous";

let state: MediaState = EMPTY;
const listeners = new Set<() => void>();
let controller: ((command: MediaCommand) => void) | undefined;

export const mediaFeed = {
  get: (): MediaState => state,
  set(next: MediaState): void {
    if (next === state) return;
    state = next;
    for (const notify of listeners) notify();
  },
  subscribe(notify: () => void): () => void {
    listeners.add(notify);
    return () => listeners.delete(notify);
  },
  /** 按了组件上的按钮；还没接上接口（测试、刚启动）就什么都不做 */
  control(command: MediaCommand): void {
    controller?.(command);
  },
  setController(fn: ((command: MediaCommand) => void) | undefined): void {
    controller = fn;
  },
};

/**
 * 推送 media.changed：{available, nowPlaying（不带封面）, hasArtwork}。写进缓存；
 * 同一首歌已经取到的封面留着；封面有了（hasArtwork）而手里还没有，就作废缓存，重取一次带封面的。
 */
export function applyMediaEvent(queryClient: QueryClient, payload: unknown): void {
  const next = readMediaState(payload);
  if (!next) return;
  const old = queryClient.getQueryData<MediaState>(qk.media);
  const np = next.nowPlaying;
  const kept = np && old?.nowPlaying?.trackKey === np.trackKey ? old.nowPlaying.artwork : undefined;
  const merged: MediaState = np && kept ? { ...next, nowPlaying: { ...np, artwork: kept } } : next;
  queryClient.setQueryData(qk.media, merged);
  const hasArtwork =
    typeof payload === "object" && payload !== null && (payload as { hasArtwork?: unknown }).hasArtwork === true;
  if (hasArtwork && np && !kept) void queryClient.invalidateQueries({ queryKey: qk.media });
}
