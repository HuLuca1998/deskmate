import { X } from "lucide-react";
import { pageUrl } from "../../../../server/src/contract/plugins/manifest.ts";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { closeDesktopCard } from "../../api/plugins.ts";
import { useAction } from "../../hooks/use-action.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { useT } from "../../i18n/use-t.ts";
import { PluginFrame } from "../../plugins/plugin-frame.tsx";
import { isLive } from "../../plugins/plugin-panels.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";

/** 叫界面做事的推送归客户端窗口管，卡片不接 */
const IGNORE_UI = { openSettings() {}, closeSettings() {}, resetDock() {} };

/**
 * 插件的桌面卡片（地址带 ?view=desktop&plugin=<插件>&card=<卡片>，窗口见 server/src/windows/desktop-card-window.ts）：
 * 透明无框的置顶小窗口，整窗就是插件的那张页面，样子全由插件定（docs/adr-010-歌词插件.md §5）。
 * 宿主只画两样很淡的东西，平时看不见、鼠标移上来才淡入（只动透明度）：
 * 一圈细边加左上角的插件名（adr-009 §5：标出是哪个插件，页面冒充不了 app 的对话框）；
 * 上沿一条拖动窗口的条，右端一个关掉卡片的叉。插件页面在跨来源的 iframe 里，它那边的 app-region 不生效，
 * 所以拖动条放在宿主这层、盖在 iframe 上沿：被盖住的那一窄条插件页面点不到，这是已知的代价。
 */
export function DesktopApp({ initial, plugin, card }: { initial: Settings; plugin: string; card: string }) {
  const { t } = useT();
  const { settings } = useSettings(initial);
  useLook(settings);
  useEvents(IGNORE_UI);
  const { plugins } = usePlugins();
  const close = useAction(closeDesktopCard);
  const info = plugins.find((p) => p.manifest.id === plugin);
  const entry = info?.manifest.desktop.find((d) => d.id === card);
  // 插件还没取到、关了、没有这张卡片：什么都不画（窗口是透明的，主进程在插件停了时会把卡片关掉）
  if (!info || !entry || !isLive(info)) return null;
  const name = t(pluginTextKey.name(plugin));
  const title = t(pluginTextKey.desktop(plugin, card));
  const closeLabel = t("plugins:desktop.close", { name: title });
  return (
    <div className="group relative size-full">
      <PluginFrame plugin={plugin} src={pageUrl(info.manifest, entry.page)} title={title} />
      {/* 一圈细边：不接鼠标，只在悬停时淡入 */}
      <div className="pointer-events-none absolute inset-0 rounded-tile opacity-0 shadow-[inset_0_0_0_1px_var(--border)] transition-opacity duration-200 group-hover:opacity-100" />
      <div className="absolute inset-x-0 top-0 flex h-[22px] items-center gap-1 pr-0.5 pl-2 opacity-0 transition-opacity duration-200 select-none [-webkit-app-region:drag] group-hover:opacity-100">
        <span className="max-w-[60%] truncate rounded-full bg-background/80 px-1.5 text-[10px] leading-4 text-muted-foreground">
          {name}
        </span>
        <button
          type="button"
          className="ml-auto grid size-[18px] place-items-center rounded-full bg-background/80 text-muted-foreground transition-colors duration-100 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [-webkit-app-region:no-drag]"
          title={closeLabel}
          aria-label={closeLabel}
          onClick={() => void close.run(plugin, card)}
        >
          <X className="size-3" strokeWidth={2.4} />
        </button>
      </div>
    </div>
  );
}
