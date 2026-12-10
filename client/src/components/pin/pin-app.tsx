import { useQueryClient } from "@tanstack/react-query";
import { Pin } from "lucide-react";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { usePins } from "../../hooks/use-pins.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { HomePanel } from "../../panels/home/home-panel.tsx";
import { sendOpen } from "../../plugins/open-bus.ts";
import { PluginPanelBody } from "../../plugins/plugin-panel.tsx";
import { isPluginPanelId, openerPanel } from "../../plugins/plugin-panels.ts";
import { usePluginPanelSync } from "../../plugins/use-plugin-panels.ts";
import { useHomeWidgets } from "../../widgets/home-widgets.ts";
import { Tip } from "../tooltip.tsx";

/** 叫界面做事的推送（打开设置之类）归客户端窗口管，小窗口不接 */
const IGNORE_UI = { openSettings() {}, closeSettings() {}, resetDock() {} };

/**
 * 固定在桌面上的小窗口（product.md 第 59、70 条）：
 * 极简满铺，无常驻顶栏也无多余标题徽标；顶部仅留隐形拖动条，
 * 鼠标进入窗口时右上角浮出极简悬浮按钮，移出自动隐藏。
 */
export function PinApp({ panel, initial }: { panel: string; initial: Settings }) {
  const { t } = useT();
  const { settings } = useSettings(initial);
  useLook(settings);
  // 该开的东西归这个小窗口里的面板管时（客户端窗口转来的、agent 的工具发来的）：送进自己的页面（product.md 第 108 条）
  const queryClient = useQueryClient();
  useEvents({
    ...IGNORE_UI,
    openTarget: ({ target, source }) => {
      const plugins = queryClient.getQueryData<PluginInfo[]>(qk.plugins) ?? [];
      if (openerPanel(plugins, target) === panel) sendOpen(panel, { target, source });
    },
  });
  const pins = usePins();
  const home = useHomeWidgets();
  // 插件菜单项的面板也能固定出来：这个窗口自己也要知道有哪些插件面板
  usePluginPanelSync();
  return (
    <div className="group relative size-full overflow-hidden bg-background text-foreground">
      {/* 小窗口露出来时内容浮上来（审查第 10 条；--dur-3 弹出，减少动态效果时不播），铺满整个窗口 */}
      <main className="size-full animate-[enter-rise_var(--dur-3)_var(--ease-pop)_backwards]">
        {panel === "home" ? (
          <HomePanel registry={home.registry} layout={home.layout} pinned />
        ) : isPluginPanelId(panel) ? (
          // 插件列表还没到时它自己先空着，到了再画（plugins/plugin-panel.tsx）
          <PluginPanelBody id={panel} />
        ) : (
          <p className="grid h-full place-items-center text-xs text-muted-foreground">{t("shell:pin.missing")}</p>
        )}
      </main>
      {/* 顶部隐形拖动条（拖窗口位置），操作按钮统一放在右下角悬浮、移出虚化隐藏（product.md 第 70、80 条） */}
      <div className="absolute inset-x-0 top-0 z-20 h-7 select-none [-webkit-app-region:drag]" />
      <div className="pointer-events-none absolute right-3 bottom-3 z-20 flex scale-[0.94] items-center rounded-full bg-popover p-1 opacity-0 shadow-dialog ring-1 ring-border transition-[opacity,transform,translate,scale] duration-(--dur-2) ease-out-soft [-webkit-app-region:no-drag] group-hover:pointer-events-auto group-hover:opacity-75 hover:!scale-100 hover:!opacity-100 focus-within:pointer-events-auto focus-within:scale-100 focus-within:opacity-100">
        <Tip label={t("shell:pin.unpin")} side="top">
          <button
            type="button"
            className="dm-press-icon grid size-7 place-items-center rounded-full bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border outline-none hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-ring"
            aria-pressed
            aria-label={t("shell:pin.unpin")}
            onClick={() => pins.unpin(panel)}
          >
            <Pin className="size-3.5" fill="currentColor" />
          </button>
        </Tip>
      </div>
    </div>
  );
}
