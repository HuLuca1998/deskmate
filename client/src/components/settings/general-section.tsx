import { Copy, Eraser, FolderOpen, RefreshCw, SlidersHorizontal, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { formatBytes, useStorage } from "../../hooks/use-storage.ts";
import { useT } from "../../i18n/use-t.ts";
import { copyText } from "../../lib/copy-text.ts";
import { isDesktop } from "../../lib/platform.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { ConfirmDialog } from "../shell/project-menu-dialogs.tsx";
import { Tip, TipButton } from "../tooltip.tsx";
import type { SettingItem, SettingsEnv, SettingsSection } from "./sections.ts";

/**
 * 「通用」设置页（docs/adr-014、product.md 第 81 条）：
 * 展示 Deskmate 专属目录（~/.deskmate）路径、一键访达打开、复制路径，
 * 以及按更新与各插件隔离统计的缓存占用与一键清理（清理不动任何配置与业务数据）。
 */

function HomeDirControl() {
  const { t } = useT();
  const storage = useStorage();
  const dir = storage.summary?.homeDir ?? "~/.deskmate";
  const copyLabel = t("settings:general.homeDir.copy");
  const openLabel = t("settings:general.homeDir.open");

  const copyPath = async () => {
    if (await copyText(dir)) toast.success(t("settings:general.homeDir.copied"));
    else toast.error(t("common:copyFailed"));
  };

  return (
    <div className="flex max-w-[65%] min-w-0 items-center gap-1.5">
      <Tip label={dir}>
        <code className="max-w-[260px] truncate rounded-md bg-secondary/70 px-2.5 py-1.5 font-mono text-xs text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)] select-text">
          {dir}
        </code>
      </Tip>
      <TipButton
        label={copyLabel}
        variant="secondary"
        size="icon-sm"
        onClick={() => void copyPath()}
        className="rounded-md"
      >
        <Copy />
      </TipButton>
      {isDesktop ? (
        <TipButton
          label={openLabel}
          variant="secondary"
          size="icon-sm"
          disabled={storage.open.pending}
          onClick={() => void storage.open.run({ target: "home" })}
          className="rounded-md"
        >
          <FolderOpen />
        </TipButton>
      ) : null}
    </div>
  );
}

function CacheControl() {
  const { t } = useT();
  const storage = useStorage();
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const summary = storage.summary;
  const total = summary?.totalCacheBytes ?? 0;
  const updatesBytes = summary?.updatesCacheBytes ?? 0;
  const plugins = summary?.pluginsCache ?? [];
  const refreshLabel = t("settings:general.cache.refresh");
  const openCacheLabel = t("settings:general.cache.open");
  const clearAllLabel = t("settings:general.cache.clearAll");

  const clearAll = async () => {
    const next = await storage.clear.run({ scope: "all" });
    if (next) {
      setConfirmClearAll(false);
      toast.success(t("settings:general.cache.clearedAll"));
    }
  };

  const clearUpdates = async () => {
    const next = await storage.clear.run({ scope: "updates" });
    if (next) toast.success(t("settings:general.cache.clearedUpdates"));
  };

  const clearPlugin = async (pluginId: string, label: string) => {
    const next = await storage.clear.run({ scope: "plugin", pluginId });
    if (next) toast.success(t("settings:general.cache.clearedPlugin", { name: label }));
  };

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3 rounded-xl bg-group px-4 py-3 shadow-[inset_0_0_0_1px_var(--group-ring)]">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("settings:general.cache.total")}</span>
          <b className="font-mono text-base font-semibold tabular-nums">{formatBytes(total)}</b>
        </div>
        <div className="flex items-center gap-1">
          <TipButton
            label={refreshLabel}
            variant="ghost"
            size="icon-sm"
            aria-busy={storage.refreshing || undefined}
            disabled={storage.refreshing}
            onClick={storage.refresh}
            className="rounded-md text-muted-foreground"
          >
            <RefreshCw className={storage.refreshing ? "animate-spin" : undefined} />
          </TipButton>
          {isDesktop ? (
            <TipButton
              label={openCacheLabel}
              variant="ghost"
              size="icon-sm"
              disabled={storage.open.pending}
              onClick={() => void storage.open.run({ target: "cache" })}
              className="rounded-md text-muted-foreground"
            >
              <FolderOpen />
            </TipButton>
          ) : null}
          <span aria-hidden className="mx-1 h-4 w-px bg-border" />
          <TipButton
            label={clearAllLabel}
            variant="destructive"
            size="icon-sm"
            data-cache-clear-all=""
            disabled={storage.clear.pending || total === 0}
            onClick={() => setConfirmClearAll(true)}
            className="rounded-md ring-1 ring-inset ring-destructive-border"
          >
            <Trash2 />
          </TipButton>
        </div>
      </div>

      {updatesBytes > 0 || plugins.length > 0 ? (
        <div className="flex flex-col divide-y divide-border rounded-xl bg-group px-4 shadow-[inset_0_0_0_1px_var(--group-ring)]">
          {updatesBytes > 0 ? (
            <div className="flex items-center justify-between gap-3 py-2 text-xs">
              <span className="truncate font-medium">{t("settings:general.cache.updates")}</span>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-muted-foreground tabular-nums">{formatBytes(updatesBytes)}</span>
                <TipButton
                  label={t("settings:general.cache.clearUpdates")}
                  variant="ghost"
                  size="icon-xs"
                  disabled={storage.clear.pending}
                  onClick={() => void clearUpdates()}
                  className="rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                >
                  <Eraser />
                </TipButton>
              </div>
            </div>
          ) : null}
          {plugins.map((entry) => {
            const key = pluginTextKey.name(entry.id);
            const translated = t(key);
            const label = translated === key ? entry.id : translated;
            const clearLabel = t("settings:general.cache.clearPlugin", { name: label });
            const openLabel = t("settings:general.cache.openPlugin", { name: label });
            return (
              <div key={entry.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                <span className="truncate font-medium">{label}</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="font-mono text-muted-foreground tabular-nums">{formatBytes(entry.bytes)}</span>
                  {isDesktop ? (
                    <TipButton
                      label={openLabel}
                      variant="ghost"
                      size="icon-xs"
                      disabled={storage.open.pending}
                      onClick={() => void storage.open.run({ target: "pluginCache", pluginId: entry.id })}
                      className="rounded-sm text-muted-foreground"
                    >
                      <FolderOpen />
                    </TipButton>
                  ) : null}
                  {isDesktop ? <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" /> : null}
                  <TipButton
                    label={clearLabel}
                    variant="ghost"
                    size="icon-xs"
                    disabled={storage.clear.pending}
                    onClick={() => void clearPlugin(entry.id, label)}
                    className="rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                  >
                    <Eraser />
                  </TipButton>
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmClearAll}
        pending={storage.clear.pending}
        title={t("settings:general.cache.clearAllConfirmTitle", { size: formatBytes(total) })}
        note={t("settings:general.cache.clearAllConfirmNote")}
        confirm={t("settings:general.cache.clearAllShort")}
        onClose={() => setConfirmClearAll(false)}
        onConfirm={() => void clearAll()}
      />
    </div>
  );
}

function GeneralSwitch(props: {
  env: SettingsEnv;
  field: "launchAtLogin" | "startHidden" | "keepAwake" | "hideMenubarIcon";
  labelKey: string;
}) {
  const { t } = useT();
  const checked = props.env.settings.general[props.field];
  return (
    <Switch
      aria-label={t(props.labelKey)}
      checked={checked}
      onCheckedChange={(on) => props.env.patch({ general: { [props.field]: on } })}
    />
  );
}

const ITEMS: SettingItem[] = [
  {
    id: "launchAtLogin",
    group: "settings:general.group.app",
    name: "settings:general.launchAtLogin.name",
    note: "settings:general.launchAtLogin.note",
    visible: () => isDesktop,
    control: (env) => <GeneralSwitch env={env} field="launchAtLogin" labelKey="settings:general.launchAtLogin.name" />,
  },
  {
    id: "startHidden",
    group: "settings:general.group.app",
    name: "settings:general.startHidden.name",
    note: "settings:general.startHidden.note",
    visible: () => isDesktop,
    control: (env) => <GeneralSwitch env={env} field="startHidden" labelKey="settings:general.startHidden.name" />,
  },
  {
    id: "keepAwake",
    group: "settings:general.group.app",
    name: "settings:general.keepAwake.name",
    note: "settings:general.keepAwake.note",
    visible: () => isDesktop,
    control: (env) => <GeneralSwitch env={env} field="keepAwake" labelKey="settings:general.keepAwake.name" />,
  },
  {
    id: "hideMenubarIcon",
    group: "settings:general.group.app",
    name: "settings:general.hideMenubarIcon.name",
    note: "settings:general.hideMenubarIcon.note",
    visible: () => isDesktop,
    control: (env) => (
      <GeneralSwitch env={env} field="hideMenubarIcon" labelKey="settings:general.hideMenubarIcon.name" />
    ),
  },
  {
    id: "homeDir",
    group: "settings:general.group.storage",
    name: "settings:general.homeDir.name",
    note: "settings:general.homeDir.note",
    control: () => <HomeDirControl />,
  },
  {
    id: "cache",
    group: "settings:general.group.storage",
    name: "settings:general.cache.name",
    note: "settings:general.cache.note",
    block: true,
    control: () => <CacheControl />,
  },
];

export const GENERAL_SECTION: SettingsSection = {
  id: "general",
  title: "settings:section.general",
  icon: <SlidersHorizontal />,
  items: ITEMS,
};
