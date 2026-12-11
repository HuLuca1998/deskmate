import type { EventHub } from "../http/events-hub.ts";
import { DiscordIpc } from "../modules/discord/ipc.ts";
import { DiscordService } from "../modules/discord/service.ts";
import { MediaService } from "../modules/media/service.ts";
import type { JsonFile } from "../store/json-file.ts";
import {
  findMediaControl,
  type MediaTool,
  mediaControlTool,
} from "./media-control.ts";

/**
 * 起「正在播放」（adr-011）和 Discord「正在收听」（adr-012）。
 * 找不到 media-control 时正在播放不可用，app 照常能用；自查不起，免得读到主人在放的歌。
 * 自查与默认开发态不连本机 Discord（allowDiscord），免得顶掉正式版的线上状态。
 */
export function startNowPlaying(opts: {
  selfCheck: boolean;
  allowDiscord: boolean;
  events: EventHub;
  discordFile: JsonFile;
  /** 测试换成假的播放器 */
  tool?: MediaTool;
}): { media: MediaService; discord: DiscordService } {
  const bin = opts.selfCheck
    ? undefined
    : findMediaControl(process.env, process.resourcesPath);
  if (!opts.selfCheck && !bin) {
    console.warn(
      "media-control not found: now-playing unavailable (install via brew install media-control)",
    );
  }
  const media = new MediaService(
    opts.events,
    opts.tool ?? (bin ? mediaControlTool(bin) : undefined),
  );
  media.start();
  const discord = new DiscordService({
    file: opts.discordFile,
    events: opts.events,
    media,
    ipc: opts.allowDiscord ? new DiscordIpc() : undefined,
  });
  discord.start();
  return { media, discord };
}
