import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import type { SettingItem, SettingsEnv } from "./sections.ts";

/** 一行设置：左边名字和一句说明，右边一个控件；控件大的另起一行占满；bare 只画控件本身（product.md 第 43 条） */
export function SettingRow({ item, env, last = false }: { item: SettingItem; env: SettingsEnv; last?: boolean }) {
  const { t } = useT();
  if (item.bare) {
    return (
      <div
        className={cn(
          item.divided ? "py-3" : "py-2",
          !last && (item.divided ? "shadow-[inset_0_-1px_0_var(--border)]" : "mb-1"),
        )}
      >
        {item.control(env) as ReactNode}
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex min-h-[54px] items-center gap-5 py-3",
        !last && "shadow-[inset_0_-1px_0_var(--border)]",
        item.block && "flex-col items-stretch gap-2.5",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-[13px] font-medium text-foreground">{t(item.name)}</b>
        {item.note ? (
          <small className="text-xs leading-[1.45] text-muted-foreground">{t(item.note, item.noteParams)}</small>
        ) : null}
      </div>
      {item.control(env) as ReactNode}
    </div>
  );
}
