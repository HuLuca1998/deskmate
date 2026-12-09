import { Copy, Eraser, FolderOpen, RefreshCw, SlidersHorizontal } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { formatBytes, useStorage } from "../../hooks/use-storage.ts";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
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
    try {
      await navigator.clipboard.writeText(dir);
      toast.success(t("settings:general.homeDir.copied"));
    } catch {
      // 剪贴板不可用时静默
    }
  };

  return (
    <div className="flex max-w-[65%] min-w-0 items-center gap-1.5">
      <code
        title={dir}
        className="max-w-[260px] truncate rounded-md bg-secondary/70 px-2.5 py-1.5 font-mono text-xs text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)] select-text"
      >
        {dir}
      </code>
      <Button
        variant="secondary"
        size="icon-sm"
        title={copyLabel}
        aria-label={copyLabel}
        onClick={() => void copyPath()}
      >
        <Copy />
      </Button>
      {isDesktop ? (
        <Button
          variant="secondary"
          size="icon-sm"
          title={openLabel}
          aria-label={openLabel}
          disabled={storage.open.pending}
          onClick={() => void storage.open.run({ target: "home" })}
        >
          <FolderOpen />
        </Button>
      ) : null}
    </div>
  );
}

function CacheControl() {
  const { t } = useT();
  const storage = useStorage();
  const summary = storage.summary;
  const total = summary?.totalCacheBytes ?? 0;
  const updatesBytes = summary?.updatesCacheBytes ?? 0;
  const plugins = summary?.pluginsCache ?? [];
  const refreshLabel = t("settings:general.cache.refresh");
  const openCacheLabel = t("settings:general.cache.open");
  const clearAllLabel = t("settings:general.cache.clearAll");

  const clearAll = async () => {
    const next = await storage.clear.run({ scope: "all" });
    if (next) toast.success(t("settings:general.cache.clearedAll"));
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
      <div className="flex items-center justify-between gap-3 rounded-lg bg-secondary/45 px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-xs text-muted-foreground">{t("settings:general.cache.total")}</span>
          <b className="font-mono text-base font-semibold tabular-nums">{formatBytes(total)}</b>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            variant="ghost"
            size="icon-sm"
            title={refreshLabel}
            aria-label={refreshLabel}
            disabled={storage.refreshing}
            onClick={storage.refresh}
          >
            <RefreshCw className={storage.refreshing ? "animate-spin" : undefined} />
          </Button>
          {isDesktop ? (
            <Button
              variant="ghost"
              size="icon-sm"
              title={openCacheLabel}
              aria-label={openCacheLabel}
              disabled={storage.open.pending}
              onClick={() => void storage.open.run({ target: "cache" })}
            >
              <FolderOpen />
            </Button>
          ) : null}
          <Button
            variant="secondary"
            size="icon-sm"
            title={clearAllLabel}
            aria-label={clearAllLabel}
            disabled={storage.clear.pending || total === 0}
            onClick={() => void clearAll()}
          >
            <Eraser />
          </Button>
        </div>
      </div>

      {updatesBytes === 0 && plugins.length === 0 ? (
        <p className="m-0 px-1 text-xs leading-relaxed text-muted-foreground">{t("settings:general.cache.empty")}</p>
      ) : (
        <div className="flex flex-col divide-y divide-border rounded-lg bg-secondary/30 px-3 shadow-[inset_0_0_0_1px_var(--border)]">
          {updatesBytes > 0 ? (
            <div className="flex items-center justify-between gap-3 py-2 text-xs">
              <span className="truncate font-medium">{t("settings:general.cache.updates")}</span>
              <div className="flex shrink-0 items-center gap-2">
                <span className="font-mono text-muted-foreground tabular-nums">{formatBytes(updatesBytes)}</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title={t("settings:general.cache.clearUpdates")}
                  aria-label={t("settings:general.cache.clearUpdates")}
                  disabled={storage.clear.pending}
                  onClick={() => void clearUpdates()}
                >
                  <Eraser />
                </Button>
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
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title={openLabel}
                      aria-label={openLabel}
                      disabled={storage.open.pending}
                      onClick={() => void storage.open.run({ target: "pluginCache", pluginId: entry.id })}
                    >
                      <FolderOpen />
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title={clearLabel}
                    aria-label={clearLabel}
                    disabled={storage.clear.pending}
                    onClick={() => void clearPlugin(entry.id, label)}
                  >
                    <Eraser />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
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
