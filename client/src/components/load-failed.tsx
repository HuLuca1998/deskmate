import { RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "../i18n/use-t.ts";
import { TipButton } from "./tooltip.tsx";

/**
 * 读数据失败时的样子：一句「没取到」加一个重试键。
 * 请求不自动重试（main.tsx 里 retry: false），不放这一块的话失败会被画成「空」或永远的骨架，主人看不出是出错了。
 * inline 是嵌在一行里的（设置的分组行、展开的小块），默认是占一整块的。
 */
export function LoadFailed({
  onRetry,
  busy = false,
  inline = false,
  className,
}: {
  onRetry(): void;
  busy?: boolean;
  inline?: boolean;
  className?: string;
}) {
  const { t } = useT();
  const retry = t("common:retry");
  return (
    <div
      data-load-failed=""
      role="alert"
      className={cn(
        "flex items-center gap-2 text-xs text-muted-foreground",
        inline
          ? "justify-between py-2"
          : "justify-center rounded-xl bg-secondary/25 px-4 py-10 ring-1 ring-inset ring-border",
        className,
      )}
    >
      <span>{t("common:loadFailed")}</span>
      <TipButton label={retry} variant="ghost" size="icon-sm" disabled={busy} onClick={onRetry}>
        <RotateCw className={cn("size-3.5", busy && "animate-spin")} aria-hidden />
      </TipButton>
    </div>
  );
}
