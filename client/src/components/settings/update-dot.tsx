import { cn } from "@/lib/utils";
import { useHasUpdate } from "../../hooks/use-update.ts";
import { useT } from "../../i18n/use-t.ts";

/** 有新版时的强调色小圆点：主人菜单按钮、菜单里「关于与更新」、设置左栏都挂这一个 */
export function UpdateDot({ className }: { className?: string }) {
  const { t } = useT();
  if (!useHasUpdate()) return null;
  return (
    <span data-update-dot="" className={cn("size-1.5 shrink-0 rounded-full bg-primary", className)}>
      <span className="sr-only">{t("update:check.dot")}</span>
    </span>
  );
}
