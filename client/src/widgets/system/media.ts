import type { WidgetSpec } from "../registry.ts";
import { localStore } from "./local-store.ts";

/** 播放列表里有几首（歌名、歌手是词条 widgets:media.track<n>.*），一首按 3 分钟算 */
const TRACKS = 3;
const SECONDS = 180;

const state = localStore({ track: 0, playing: false, progress: 0.32 });

/** 放着的时候每秒往前走一点；放完一首接下一首 */
function tick(): void {
  const s = state.get();
  if (!s.playing) return;
  const progress = s.progress + 1 / SECONDS;
  state.set(progress >= 1 ? { ...s, track: (s.track + 1) % TRACKS, progress: 0 } : { ...s, progress });
}

/**
 * 正在播放（product.md 第 57、58 条）：封面、歌名、歌手，上一首 / 播放暂停 / 下一首。
 * 现在只是样子：歌是写死的三首，按钮只改自己记着的状态。以后接系统的「正在播放」。
 */
export const MEDIA: WidgetSpec = {
  id: "system.media",
  name: "widgets:media.name",
  description: "widgets:media.description",
  sizes: [
    { w: 4, h: 2 },
    { w: 2, h: 1 },
  ],
  stub: true,
  view: (_size, { t }) => {
    const s = state.get();
    return {
      shape: "media",
      title: t(`widgets:media.track${s.track}.title`),
      artist: t(`widgets:media.track${s.track}.artist`),
      playing: s.playing,
      progress: s.progress,
    };
  },
  subscribe(notify) {
    const off = state.subscribe(notify);
    const timer = setInterval(tick, 1000);
    return () => {
      off();
      clearInterval(timer);
    };
  },
  act(action) {
    const s = state.get();
    if (action.type !== "press") return;
    if (action.id === "play") state.set({ ...s, playing: !s.playing });
    if (action.id === "next") state.set({ ...s, track: (s.track + 1) % TRACKS, progress: 0 });
    if (action.id === "prev") {
      // 放了几秒以上先回到开头，再按才是上一首（和系统播放器一样）
      state.set(
        s.progress * SECONDS > 3
          ? { ...s, progress: 0 }
          : { ...s, track: (s.track + TRACKS - 1) % TRACKS, progress: 0 },
      );
    }
  },
};
