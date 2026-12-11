import fs from "node:fs";
import path from "node:path";
import type { MediaTool } from "../media/media-control.ts";

/**
 * 假的 media-control（serve.ts --test --seed=media）：放着一首歌，能暂停、拖进度、切歌。
 * 给自查看正在播放组件和歌词插件的样子；歌名是真的，歌词插件会真去网上查词。
 */
/** 歌单放在 JSON 里：歌名是真的（有中文），不进界面文案的检查 */
const SONGS = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "media-songs.json"), "utf8"),
) as { title: string; artist: string; album: string; seconds: number }[];

export function fakeMediaTool(now: () => number = Date.now): MediaTool {
  let index = 0;
  let playing = true;
  let elapsed = 30;
  let at = now();
  let emit: ((raw: unknown) => void) | undefined;
  const position = () => elapsed + (playing ? (now() - at) / 1000 : 0);
  const payload = () => {
    const s = SONGS[index] ?? SONGS[0];
    return {
      title: s?.title,
      artist: s?.artist,
      album: s?.album,
      bundleIdentifier: "com.apple.Music",
      playing,
      durationMicros: (s?.seconds ?? 0) * 1e6,
      elapsedTimeMicros: Math.round(position() * 1e6),
      timestampEpochMicros: now() * 1000,
      playbackRate: playing ? 1 : 0,
    };
  };
  const set = (next: { playing?: boolean; elapsed?: number }) => {
    elapsed = next.elapsed ?? position();
    at = now();
    if (next.playing !== undefined) playing = next.playing;
    emit?.(payload());
  };
  return {
    stream(onPayload) {
      emit = onPayload;
      queueMicrotask(() => onPayload(payload()));
      return () => {
        emit = undefined;
      };
    },
    get: async () => payload(),
    async send(args) {
      const [cmd, arg] = args;
      if (cmd === "play") set({ playing: true });
      else if (cmd === "pause") set({ playing: false });
      else if (cmd === "toggle-play-pause") set({ playing: !playing });
      else if (cmd === "seek") set({ elapsed: Number(arg) });
      else if (cmd === "next-track" || cmd === "previous-track") {
        index = (index + 1) % SONGS.length;
        set({ elapsed: 0, playing: true });
      }
    },
  };
}
