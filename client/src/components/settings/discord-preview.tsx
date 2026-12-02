import { Music } from "lucide-react";
import { useState } from "react";
import {
  type DiscordDisplayField,
  type DiscordLineField,
  type DiscordSettings,
  type DiscordStatus,
  playerMetaOf,
} from "../../../../server/src/contract/discord.ts";
import type { NowPlaying } from "../../../../server/src/contract/media.ts";
import { type Translate, useT } from "../../i18n/use-t.ts";

interface PreviewProps {
  settings: DiscordSettings;
  status: DiscordStatus;
  nowPlaying: NowPlaying | null;
}

function previewLine(
  field: DiscordLineField,
  track: { title: string; artist: string; album: string },
  addPrefix: boolean,
  t: Translate,
): string | undefined {
  if (field === "none") return undefined;
  if (field === "title") return track.title;
  if (field === "artist")
    return addPrefix ? t("settings:discord.preview.prefixArtist", { value: track.artist }) : track.artist;
  return addPrefix ? t("settings:discord.preview.prefixAlbum", { value: track.album }) : track.album;
}

function displayValue(field: DiscordDisplayField, track: { title: string; artist: string; player: string }): string {
  if (field === "title") return track.title;
  if (field === "artist") return track.artist;
  return track.player;
}

function Avatar({ name, url, size = "md" }: { name: string; url?: string; size?: "sm" | "md" | "lg" }) {
  const cls = size === "lg" ? "size-12 text-base" : size === "sm" ? "size-7 text-[11px]" : "size-8 text-xs";
  const initial = (name.trim()[0] ?? "U").toUpperCase();
  const [brokenUrl, setBrokenUrl] = useState<string | undefined>(undefined);
  return (
    <span
      className={`relative grid shrink-0 place-items-center overflow-hidden rounded-full bg-primary/18 font-semibold text-primary ring-2 ring-background ${cls}`}
    >
      {url && brokenUrl !== url ? (
        <img src={url} alt="" className="size-full object-cover" onError={() => setBrokenUrl(url)} />
      ) : (
        initial
      )}
    </span>
  );
}

/**
 * Discord 实时预览卡（照用户发来的 Lyrimuse Discord 设置参考图）：
 * 左侧是个人资料卡（横幅、头像、当前动态、封面与三行信息、进度条），右侧是在线成员列表预览；
 * 全程只用主题变量（07-color），随下方设置即时变化。
 */
export function DiscordPreview({ settings, status, nowPlaying }: PreviewProps) {
  const { t } = useT();
  const track = {
    title: nowPlaying?.title || t("settings:discord.preview.sampleTitle"),
    artist: nowPlaying?.artist || t("settings:discord.preview.sampleArtist"),
    album: nowPlaying?.album || t("settings:discord.preview.sampleAlbum"),
    player: nowPlaying ? playerMetaOf(nowPlaying.player).name : "NetEase Cloud Music",
    artwork: nowPlaying?.artwork,
  };
  const userName = status.user?.displayName || "Deskmate";
  const handle = status.user?.username || "deskmate";
  const avatarUrl = status.user?.avatarUrl;

  const line1 = previewLine(settings.line1, track, settings.addPrefix, t);
  const line2 = previewLine(settings.line2, track, settings.addPrefix, t);
  const line3 = previewLine(settings.line3, track, settings.addPrefix, t);
  const listening = displayValue(settings.listeningName, track);
  const compact = displayValue(settings.statusDisplay, track);

  const hintKey =
    settings.pauseBehavior === "immediate"
      ? "settings:discord.preview.hintImmediate"
      : settings.pauseBehavior === "30s"
        ? "settings:discord.preview.hint30s"
        : settings.pauseBehavior === "keep"
          ? "settings:discord.preview.hintKeep"
          : "settings:discord.preview.hint10s";

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[minmax(0,1.25fr)_minmax(0,0.95fr)] gap-3.5 rounded-xl bg-secondary/45 p-3.5 shadow-[inset_0_0_0_1px_var(--border)]">
        {/* 左侧：个人资料卡片 */}
        <div className="flex min-w-0 flex-col overflow-hidden rounded-lg bg-card shadow-tile">
          <div className="h-11 bg-gradient-to-r from-primary/35 via-primary/20 to-secondary" />
          <div className="flex flex-col px-3.5 pb-3.5">
            <div className="-mt-6 mb-2 flex items-end justify-between">
              <div className="relative">
                <Avatar name={userName} url={avatarUrl} size="lg" />
                <i aria-hidden className="absolute right-0 bottom-0 size-3 rounded-full bg-ok ring-2 ring-card" />
              </div>
            </div>
            <b className="truncate text-sm font-semibold leading-tight text-foreground">{userName}</b>
            <small className="truncate text-[11px] text-muted-foreground">@{handle}</small>

            <span className="mt-2.5 mb-1.5 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
              {t("settings:discord.preview.activity")}
            </span>

            <div className="flex flex-col gap-2 rounded-lg bg-secondary/75 p-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
              <span className="truncate text-[11px] font-medium text-muted-foreground">
                {t("settings:discord.preview.listening", { name: listening })}
              </span>
              <div className="flex items-center gap-2.5">
                {settings.showArtwork ? (
                  <span className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-md bg-primary/15 text-primary shadow-[inset_0_0_0_1px_var(--border)]">
                    {track.artwork ? (
                      <img src={track.artwork} alt="" className="size-full object-cover" />
                    ) : (
                      <Music className="size-5" />
                    )}
                  </span>
                ) : null}
                <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-[11.5px] leading-snug">
                  {line1 ? <b className="truncate font-semibold text-foreground">{line1}</b> : null}
                  {line2 ? <span className="truncate text-muted-foreground">{line2}</span> : null}
                  {line3 ? <span className="truncate text-muted-foreground/85">{line3}</span> : null}
                </div>
              </div>
              {settings.showProgress ? (
                <div className="flex items-center gap-2 pt-0.5">
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">1:12</span>
                  <span className="h-1 flex-1 overflow-hidden rounded-full bg-background/70">
                    <i className="block h-full w-3/5 rounded-full bg-primary" />
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">3:24</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* 右侧：在线成员列表预览 */}
        <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-background/45 p-3 shadow-[inset_0_0_0_1px_var(--border)]">
          <span className="mb-1 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
            {t("settings:discord.preview.online")}
          </span>
          <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5 opacity-65">
            <Avatar name="Momo" size="sm" />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-xs font-medium text-foreground">Momo</span>
              <span className="truncate text-[10.5px] text-muted-foreground">
                {t("settings:discord.preview.playingGame")}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5 rounded-md bg-accent/80 px-2 py-1.5 shadow-[inset_0_0_0_1px_var(--border)]">
            <div className="relative">
              <Avatar name={userName} url={avatarUrl} size="sm" />
              <i aria-hidden className="absolute right-0 bottom-0 size-2 rounded-full bg-ok ring-1 ring-card" />
            </div>
            <div className="flex min-w-0 flex-col">
              <b className="truncate text-xs font-semibold text-foreground">{userName}</b>
              <span className="flex min-w-0 items-center gap-1 text-[10.5px] text-primary">
                <Music className="size-2.5 shrink-0" />
                <span className="truncate">{compact}</span>
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5 opacity-55">
            <Avatar name="Ryan" size="sm" />
            <span className="truncate text-xs font-medium text-foreground">Ryan</span>
          </div>
          <div className="flex items-center gap-2.5 rounded-md px-2 py-1.5 opacity-55">
            <Avatar name="Alex" size="sm" />
            <span className="truncate text-xs font-medium text-foreground">Alex</span>
          </div>
        </div>
      </div>
      <p className="m-0 text-center text-[11px] text-muted-foreground">{t(hintKey)}</p>
    </div>
  );
}
