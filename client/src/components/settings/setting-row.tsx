import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import type { SettingItem, SettingsEnv } from "./sections.ts";

/** 一行设置：左边名字和一句说明，右边一个控件；控件大的另起一行占满（product.md 第 43 条） */
export function SettingRow({ item, env }: { item: SettingItem; env: SettingsEnv }) {
  const { t } = useT();
  return (
    <div
      className={cn(
        "flex min-h-[62px] items-center gap-5 py-3 shadow-[inset_0_-1px_0_var(--border)]",
        item.block && "flex-col items-stretch gap-2.5",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-[13px] font-semibold">{t(item.name)}</b>
        <small className="text-xs leading-[1.45] text-muted-foreground">{t(item.note, item.noteParams)}</small>
      </div>
      {item.control(env) as ReactNode}
    </div>
  );
}
