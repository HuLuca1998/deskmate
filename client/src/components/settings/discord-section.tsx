import { ChevronsUpDown, Headphones } from "lucide-react";
import { useEffect, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  DISCORD_DISPLAY_FIELDS,
  DISCORD_LINE_FIELDS,
  DISCORD_PAUSE_BEHAVIORS,
  type DiscordDisplayField,
  type DiscordLineField,
  type DiscordPauseBehavior,
} from "../../../../server/src/contract/discord.ts";
import { useDiscord } from "../../hooks/use-discord.ts";
import { useMedia } from "../../hooks/use-media.ts";
import { useT } from "../../i18n/use-t.ts";
import { DiscordPreview } from "./discord-preview.tsx";
import type { SettingItem, SettingsSection } from "./sections.ts";
import { Segmented } from "./segmented.tsx";

type DiscordTab = "content" | "appearance" | "privacy";

function SelectPill<T extends string>(props: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange(value: T): void;
}) {
  const current = props.options.find((o) => o.value === props.value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={props.label}
        className="flex h-8 min-w-28 items-center justify-between gap-2 rounded-full bg-secondary px-3 text-xs font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)] outline-none transition-colors duration-(--dur-1) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate">{current?.label}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuRadioGroup value={props.value} onValueChange={(v) => props.onChange(String(v) as T)}>
          {props.options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function GroupCard(props: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="px-1 text-[11px] font-semibold tracking-wider text-muted-foreground">{props.title}</h3>
      <div className="divide-y divide-border overflow-hidden rounded-xl bg-secondary/35 shadow-[inset_0_0_0_1px_var(--border)]">
        {props.children}
      </div>
    </div>
  );
}

function CardRow(props: { label: string; note?: string; control: React.ReactNode }) {
  return (
    <div className="flex min-h-[50px] items-center justify-between gap-4 px-3.5 py-2.5">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] font-medium text-foreground">{props.label}</span>
        {props.note ? <small className="text-xs leading-snug text-muted-foreground">{props.note}</small> : null}
      </div>
      <div className="shrink-0">{props.control}</div>
    </div>
  );
}

/**
 * Discord「正在收听」独立设置页（product.md 第 71 条、docs/adr-012-Discord正在收听.md）：
 * 顶部居中英雄区与状态胶囊开关 + 实时预览卡 + 三栏分组圆角卡片设置。
 */
function DiscordPanel() {
  const { t } = useT();
  const { state, patch } = useDiscord();
  const media = useMedia();
  const { settings, status } = state;
  const [tab, setTab] = useState<DiscordTab>("content");
  const [draftId, setDraftId] = useState(settings.clientId);

  useEffect(() => setDraftId(settings.clientId), [settings.clientId]);

  const lineOptions = DISCORD_LINE_FIELDS.map((v) => ({
    value: v,
    label: t(`settings:discord.field.${v}`),
  }));
  const displayOptions = DISCORD_DISPLAY_FIELDS.map((v) => ({
    value: v,
    label: t(`settings:discord.field.${v}`),
  }));
  const pauseOptions = DISCORD_PAUSE_BEHAVIORS.map((v) => ({
    value: v,
    label: t(`settings:discord.pauseBehavior.${v}`),
  }));

  const statusText = !settings.enabled
    ? t("settings:discord.status.off")
    : status.connected
      ? t("settings:discord.status.connected")
      : status.connecting
        ? t("settings:discord.status.connecting")
        : t("settings:discord.status.disconnected");

  const statusDot = !settings.enabled
    ? "bg-muted-foreground/50"
    : status.connected
      ? "bg-ok"
      : status.connecting
        ? "bg-warn"
        : "bg-destructive";

  return (
    <div className="flex flex-col gap-5 pb-2">
      {/* 顶部英雄区 + 实时状态与总开关胶囊 */}
      <div className="flex flex-col items-center gap-2.5 pt-1 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-primary/15 text-primary shadow-[inset_0_0_0_1px_var(--border)]">
          <Headphones className="size-6" />
        </span>
        <div className="flex flex-col gap-0.5">
          <b className="text-base font-semibold tracking-tight text-foreground">{t("settings:section.discord")}</b>
          <small className="text-xs text-muted-foreground">{t("settings:discord.subtitle")}</small>
        </div>
        <div className="mt-1 inline-flex items-center gap-3 rounded-full bg-secondary/75 py-1.5 pr-2 pl-3 shadow-[inset_0_0_0_1px_var(--border)]">
          <span className="flex items-center gap-2 text-xs">
            {status.user?.avatarUrl ? (
              <img src={status.user.avatarUrl} alt="" className="size-5 rounded-full object-cover" />
            ) : (
              <i aria-hidden className={cn("size-2 rounded-full", statusDot)} />
            )}
            {status.user ? (
              <span className="font-medium text-foreground">
                {status.user.displayName}{" "}
                <span className="font-normal text-muted-foreground">@{status.user.username}</span>
              </span>
            ) : null}
            <span className={cn("font-medium", status.connected ? "text-ok" : "text-muted-foreground")}>
              {status.user ? `· ${statusText}` : statusText}
            </span>
          </span>
          <Switch
            aria-label={t("settings:discord.toggle")}
            checked={settings.enabled}
            onCheckedChange={(enabled) => patch({ enabled })}
          />
        </div>
      </div>

      {/* 实时预览卡 */}
      <DiscordPreview settings={settings} status={status} nowPlaying={media.nowPlaying} />

      {/* 三栏分段切换 */}
      <div className="flex justify-center">
        <Segmented<DiscordTab>
          label={t("settings:section.discord")}
          value={tab}
          options={[
            { value: "content", label: t("settings:discord.tabs.content") },
            { value: "appearance", label: t("settings:discord.tabs.appearance") },
            { value: "privacy", label: t("settings:discord.tabs.privacy") },
          ]}
          onChange={setTab}
        />
      </div>

      {tab === "content" ? (
        <div className="flex flex-col gap-4">
          <GroupCard title={t("settings:discord.groups.song")}>
            <CardRow
              label={t("settings:discord.line1")}
              control={
                <SelectPill<DiscordLineField>
                  label={t("settings:discord.line1")}
                  value={settings.line1}
                  options={lineOptions}
                  onChange={(line1) => patch({ line1 })}
                />
              }
            />
            <CardRow
              label={t("settings:discord.line2")}
              control={
                <SelectPill<DiscordLineField>
                  label={t("settings:discord.line2")}
                  value={settings.line2}
                  options={lineOptions}
                  onChange={(line2) => patch({ line2 })}
                />
              }
            />
            <CardRow
              label={t("settings:discord.line3")}
              control={
                <SelectPill<DiscordLineField>
                  label={t("settings:discord.line3")}
                  value={settings.line3}
                  options={lineOptions}
                  onChange={(line3) => patch({ line3 })}
                />
              }
            />
            <CardRow
              label={t("settings:discord.addPrefix.name")}
              note={t("settings:discord.addPrefix.note")}
              control={
                <Switch
                  aria-label={t("settings:discord.addPrefix.name")}
                  checked={settings.addPrefix}
                  onCheckedChange={(addPrefix) => patch({ addPrefix })}
                />
              }
            />
          </GroupCard>

          <GroupCard title={t("settings:discord.groups.statusText")}>
            <CardRow
              label={t("settings:discord.listeningName.name")}
              note={t("settings:discord.listeningName.note")}
              control={
                <Segmented<DiscordDisplayField>
                  label={t("settings:discord.listeningName.name")}
                  value={settings.listeningName}
                  options={displayOptions}
                  onChange={(listeningName) => patch({ listeningName })}
                />
              }
            />
            <CardRow
              label={t("settings:discord.statusDisplay.name")}
              note={t("settings:discord.statusDisplay.note")}
              control={
                <Segmented<DiscordDisplayField>
                  label={t("settings:discord.statusDisplay.name")}
                  value={settings.statusDisplay}
                  options={displayOptions}
                  onChange={(statusDisplay) => patch({ statusDisplay })}
                />
              }
            />
          </GroupCard>
        </div>
      ) : null}

      {tab === "appearance" ? (
        <GroupCard title={t("settings:discord.groups.cover")}>
          <CardRow
            label={t("settings:discord.showArtwork.name")}
            note={t("settings:discord.showArtwork.note")}
            control={
              <Switch
                aria-label={t("settings:discord.showArtwork.name")}
                checked={settings.showArtwork}
                onCheckedChange={(showArtwork) => patch({ showArtwork })}
              />
            }
          />
          <CardRow
            label={t("settings:discord.showProgress.name")}
            note={t("settings:discord.showProgress.note")}
            control={
              <Switch
                aria-label={t("settings:discord.showProgress.name")}
                checked={settings.showProgress}
                onCheckedChange={(showProgress) => patch({ showProgress })}
              />
            }
          />
          <CardRow
            label={t("settings:discord.pauseBehavior.name")}
            control={
              <SelectPill<DiscordPauseBehavior>
                label={t("settings:discord.pauseBehavior.name")}
                value={settings.pauseBehavior}
                options={pauseOptions}
                onChange={(pauseBehavior) => patch({ pauseBehavior })}
              />
            }
          />
        </GroupCard>
      ) : null}

      {tab === "privacy" ? (
        <div className="flex flex-col gap-4">
          <GroupCard title={t("settings:discord.groups.privacy")}>
            <CardRow
              label={t("settings:discord.hideBrowsers.name")}
              note={t("settings:discord.hideBrowsers.note")}
              control={
                <Switch
                  aria-label={t("settings:discord.hideBrowsers.name")}
                  checked={settings.hideBrowsers}
                  onCheckedChange={(hideBrowsers) => patch({ hideBrowsers })}
                />
              }
            />
          </GroupCard>

          <GroupCard title={t("settings:discord.groups.advanced")}>
            <CardRow
              label={t("settings:discord.clientId.name")}
              note={t("settings:discord.clientId.note")}
              control={
                <Input
                  aria-label={t("settings:discord.clientId.name")}
                  value={draftId}
                  placeholder={t("settings:discord.clientId.placeholder")}
                  spellCheck={false}
                  className="h-8 w-48 font-mono text-xs select-text md:text-xs"
                  onChange={(e) => setDraftId(e.currentTarget.value)}
                  onBlur={() => {
                    if (draftId !== settings.clientId) patch({ clientId: draftId });
                  }}
                />
              }
            />
          </GroupCard>
        </div>
      ) : null}
    </div>
  );
}

const ITEMS: SettingItem[] = [
  {
    id: "discord-presence",
    name: "settings:section.discord",
    note: "settings:discord.subtitle",
    bare: true,
    control: () => <DiscordPanel />,
  },
];

export const DISCORD_SECTION: SettingsSection = {
  id: "discord",
  title: "settings:section.discord",
  icon: <Headphones />,
  items: ITEMS,
};
