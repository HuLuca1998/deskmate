import { RefreshCw, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";
import type { FallbackProps } from "./error-boundary.tsx";

/** 一个面板出错：只这一块显示出错、能重试，侧栏和别的面板照常 */
export function PanelFallback({ failure, reset }: FallbackProps) {
  const { t } = useT();
  const retry = t("common:errors.retry");
  return (
    <div role="alert" className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <p className="m-0 text-sm font-medium text-foreground">{t("common:errors.panelTitle")}</p>
      <p className="m-0 max-w-md text-xs break-words text-muted-foreground">{failure.message}</p>
      <Button variant="ghost" size="icon" title={retry} aria-label={retry} onClick={reset}>
        <RotateCcw />
      </Button>
    </div>
  );
}

/** 整个窗口出错（面板之外的地方，比如外壳本身）：说明一下，能重新加载 */
export function RootFallback({ failure }: FallbackProps) {
  const { t } = useT();
  const reload = t("common:errors.reload");
  return (
    <div
      role="alert"
      className="flex h-screen flex-col items-center justify-center gap-2 bg-background p-6 text-center"
    >
      <p className="m-0 text-sm font-medium text-foreground">{t("common:errors.rootTitle")}</p>
      <p className="m-0 max-w-md text-xs break-words text-muted-foreground">{failure.message}</p>
      <Button variant="ghost" size="icon" title={reload} aria-label={reload} onClick={() => location.reload()}>
        <RefreshCw />
      </Button>
    </div>
  );
}
