import { ROUTES } from "../../../server/src/contract/api/routes.ts";
import { type MediaAction, type MediaState, readMediaState } from "../../../server/src/contract/media.ts";
import { request } from "../lib/http.ts";

/** 读不懂的回复当成读不到：组件照常画「没有在播放」 */
const UNAVAILABLE: MediaState = { available: false, nowPlaying: null };

/** 正在播放（带封面） */
export async function getNowPlaying(): Promise<MediaState> {
  return readMediaState(await request(ROUTES.mediaGet)) ?? UNAVAILABLE;
}

/** 控制系统的播放：播放、暂停、上一首、下一首、跳到某处 */
export async function controlMedia(action: MediaAction): Promise<MediaState> {
  return readMediaState(await request(ROUTES.mediaControl, { body: action })) ?? UNAVAILABLE;
}
