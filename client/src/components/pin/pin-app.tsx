import { Pin } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { usePins } from "../../hooks/use-pins.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { useT } from "../../i18n/use-t.ts";
import { HomePanel } from "../../panels/home/home-panel.tsx";
import { useHomeWidgets } from "../../widgets/home-widgets.ts";
import { panelMeta, panelTitleKey } from "../shell/panels.ts";

/** 叫界面做事的推送（打开设置之类）归客户端窗口管，小窗口不接 */
const IGNORE_UI = { openSettings() {}, closeSettings() {}, resetDock() {} };

/**
 * 固定在桌面上的小窗口（product.md 第 59 条）：只画一个面板，顶上一条能拖着挪窗口的抬头，
 * 右端的图钉点了就放回客户端（server 关掉这个窗口）。主题、设置、组件的数据都经同一套接口和推送，
 * 和客户端里的一直是同一份。
 */
export function PinApp({ panel, initial }: { panel: string; initial: Settings }) {
  const { t } = useT();
  const { settings } = useSettings(initial);
  useLook(settings);
  useEvents(IGNORE_UI);
  const pins = usePins();
  const home = useHomeWidgets();
  const name = t(panelTitleKey(panel));
  const Icon = panelMeta(panel)?.icon;
  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <header className="flex h-9 shrink-0 items-center gap-1.5 pr-1 pl-3 text-[13px] font-semibold shadow-[inset_0_-1px_0_var(--border)] select-none [-webkit-app-region:drag]">
        {Icon ? <Icon className="size-3.5 opacity-80" /> : null}
        <span className="truncate">{name}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto text-primary [-webkit-app-region:no-drag]"
          aria-pressed
          title={t("shell:pin.unpin")}
          aria-label={t("shell:pin.unpin")}
          onClick={() => pins.unpin(panel)}
        >
          <Pin fill="currentColor" />
        </Button>
      </header>
      <main className="min-h-0 flex-1">
        {panel === "home" ? (
          <HomePanel registry={home.registry} layout={home.layout} />
        ) : (
          <p className="grid h-full place-items-center text-xs text-muted-foreground">{t("shell:pin.missing")}</p>
        )}
      </main>
    </div>
  );
}
