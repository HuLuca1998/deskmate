import { AppWindow, Pin, PinOff } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import { Tip } from "../tooltip.tsx";
import { PageCornerActions } from "./page-corner-actions.tsx";
import { panelTitleKey } from "./panels.ts";
import { useShell } from "./shell-context.ts";

/**
 * 面板固定在桌面上时，它在客户端里的位置留着（product.md 第 59 条）：
 * 显示「固定在桌面上」，放回来就回到原处；未固定时在页面右下角挂载统一悬浮操作栏（product.md 第 80 条）。
 */
export function PinGate({ id, children }: { id: string; children: ReactNode }) {
  const { t } = useT();
  const { pins } = useShell();
  if (!isDesktop) return <div className="relative h-full">{children}</div>;
  if (!pins.pinned.includes(id)) {
    return (
      <div className="relative h-full">
        {children}
        <PageCornerActions id={id} />
      </div>
    );
  }
  const name = t(panelTitleKey(id));
  return (
    <div className="flex h-full animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col items-center justify-center gap-4 bg-background px-6 text-center [background-image:var(--panel-glow)]">
      <div className="grid size-12 place-items-center rounded-full bg-secondary text-primary">
        <Pin className="size-5" fill="currentColor" />
      </div>
      <div className="space-y-1">
        <p className="text-sm font-medium">{t("shell:pin.placeholder", { name })}</p>
        <p className="max-w-72 text-xs text-muted-foreground">{t("shell:pin.placeholderHint")}</p>
      </div>
      <div className="flex gap-2">
        <Tip label={t("shell:pin.show")}>
          <Button
            variant="secondary"
            size="icon"
            className="dm-touch-target"
            aria-label={t("shell:pin.show")}
            onClick={() => pins.pin(id)}
          >
            <AppWindow />
          </Button>
        </Tip>
        <Tip label={t("shell:pin.unpin")}>
          <Button
            variant="secondary"
            size="icon"
            className="dm-touch-target"
            aria-label={t("shell:pin.unpin")}
            onClick={() => pins.unpin(id)}
          >
            <PinOff />
          </Button>
        </Tip>
      </div>
    </div>
  );
}
