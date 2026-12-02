import { Maximize2, Minimize2, Settings, X } from "lucide-react";
import { useRef } from "react";
import { pageUrl } from "../../../../server/src/contract/plugins/manifest.ts";
import type { Settings as AppSettings } from "../../../../server/src/contract/settings.ts";
import { closeDesktopCard } from "../../api/plugins.ts";
import { openSettings } from "../../api/ui.ts";
import { useAction } from "../../hooks/use-action.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { useDesktopCards, usePlugins } from "../../hooks/use-plugins.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE, exit } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { PluginFrame } from "../../plugins/plugin-frame.tsx";
import { isLive } from "../../plugins/plugin-panels.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { pluginSectionId } from "../settings/plugins-section.tsx";

/** 叫界面做事的推送归客户端窗口管，卡片不接 */
const IGNORE_UI = { openSettings() {}, closeSettings() {}, resetDock() {} };

/**
 * 插件的桌面卡片（地址带 ?view=desktop&plugin=<插件>&card=<卡片>，窗口见 server/src/windows/desktop-card-window.ts）：
 * 透明无框的置顶小窗口，支持小卡片 / 大窗口双尺寸切换（product.md 第 70 条）。
 * 宿主只在悬停时淡入细边、上沿拖动条和右上角胶囊控件（切尺寸、打开该插件设置、关闭）。
 */
export function DesktopApp({ initial, plugin, card }: { initial: AppSettings; plugin: string; card: string }) {
  const { t } = useT();
  const { settings } = useSettings(initial);
  useLook(settings);
  useEvents(IGNORE_UI);
  const { plugins } = usePlugins();
  const cards = useDesktopCards();
  const close = useAction(closeDesktopCard);
  const openPluginSettings = useAction(openSettings);
  const box = useRef<HTMLDivElement>(null);
  const info = plugins.find((p) => p.manifest.id === plugin);
  const entry = info?.manifest.desktop.find((d) => d.id === card);
  if (!info || !entry || !isLive(info)) return null;

  const key = `${plugin}.${card}`;
  const hasExpanded = Boolean(entry.expanded);
  const isExpanded = hasExpanded && cards.expanded.includes(key);
  const page = isExpanded && entry.expanded?.page ? entry.expanded.page : entry.page;
  const name = t(pluginTextKey.name(plugin));
  const title = t(pluginTextKey.desktop(plugin, card));
  const closeLabel = t("plugins:desktop.close", { name: title });
  const sizeLabel = t(isExpanded ? "plugins:desktop.compact" : "plugins:desktop.expand");
  const settingsLabel = t("plugins:desktop.openSettings", { name });

  // 关掉之前先淡出、略往下沉，再叫主进程关窗口：不突然消失（退场 = 进场 200ms × 0.6）
  const dismiss = async () => {
    const el = box.current;
    if (el && !reducedMotion()) {
      await el
        .animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(4px)" }], {
          duration: exit(DUR[2]),
          easing: EASE.in,
          fill: "forwards",
        })
        .finished.catch(() => {});
    }
    void close.run(plugin, card);
  };

  return (
    <div ref={box} className="group relative size-full">
      <PluginFrame plugin={plugin} src={pageUrl(info.manifest, page)} title={title} enter="rise" />
      {/* 一圈细边：不接鼠标，只在悬停时淡入 */}
      <div className="pointer-events-none absolute inset-0 rounded-tile opacity-0 shadow-[inset_0_0_0_1px_var(--border)] transition-opacity duration-(--dur-2) ease-(--ease-out-soft) group-hover:opacity-100 motion-reduce:transition-none" />
      {/* 悬停顶栏：左插件名，右胶囊（双尺寸切换、插件设置、关闭），中间整条可拖窗口 */}
      <div className="absolute inset-x-0 top-0 flex h-8 items-center gap-1.5 px-2.5 opacity-0 transition-opacity duration-(--dur-2) ease-(--ease-out-soft) select-none [-webkit-app-region:drag] group-hover:opacity-100 motion-reduce:transition-none">
        <span className="max-w-[45%] truncate rounded-full bg-background/75 px-2 py-0.5 text-[10px] leading-4 font-medium text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
          {name}
        </span>
        <div className="ml-auto flex items-center gap-0.5 rounded-full bg-background/75 p-0.5 shadow-[inset_0_0_0_1px_var(--border)] [-webkit-app-region:no-drag]">
          {hasExpanded ? (
            <button
              type="button"
              className="grid size-5 place-items-center rounded-full text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              title={sizeLabel}
              aria-label={sizeLabel}
              onClick={() => cards.setExpanded(plugin, card, !isExpanded)}
            >
              {isExpanded ? <Minimize2 className="size-3" /> : <Maximize2 className="size-3" />}
            </button>
          ) : null}
          <button
            type="button"
            className="grid size-5 place-items-center rounded-full text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            title={settingsLabel}
            aria-label={settingsLabel}
            onClick={() => void openPluginSettings.run(pluginSectionId(plugin))}
          >
            <Settings className="size-3" />
          </button>
          <button
            type="button"
            className="grid size-5 place-items-center rounded-full text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-destructive/15 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring"
            title={closeLabel}
            aria-label={closeLabel}
            onClick={() => void dismiss()}
          >
            <X className="size-3" strokeWidth={2.4} />
          </button>
        </div>
      </div>
    </div>
  );
}
