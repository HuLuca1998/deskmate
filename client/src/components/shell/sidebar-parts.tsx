import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";

/** 侧栏共用小件：34px 导航行样式、插件出错小签、开着/出错状态点（menu-panel、plugin-menu-group、project-menu 共用） */

export const SIDEBAR_ROW =
  "relative flex h-[34px] shrink-0 items-center gap-2.5 rounded-md px-2.5 text-body font-medium text-muted-foreground transition-[background-color,color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring active:scale-[0.97]";

/** 侧栏与浮层里的插件出错小签（自动重启中用 warn，已停止用 destructive） */
export function PluginErrorTag({ retrying }: { retrying: boolean }) {
  const { t } = useT();
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-2xs leading-none font-medium text-foreground ring-1 ring-inset",
        retrying ? "bg-warn/14 ring-warn/35" : "bg-destructive/12 ring-destructive/30",
      )}
    >
      <i aria-hidden className={cn("size-1.5 rounded-full", retrying ? "bg-warn" : "bg-destructive")} />
      {t(retrying ? "plugins:error.retryingTag" : "plugins:error.tag")}
    </span>
  );
}

/** 侧栏行尾的状态点：打开时亮主色，出错时切告警/危险色，纯图标档移至右上角 */
export function SidebarStatusDot({
  open,
  error,
  retrying,
  compact,
}: {
  open: boolean;
  error?: boolean;
  retrying?: boolean;
  compact: boolean;
}) {
  return (
    <i
      aria-hidden
      className={cn(
        "size-[5px] shrink-0 rounded-full bg-sidebar-primary opacity-0 transition-opacity duration-(--dur-1)",
        (open || error) && "opacity-100",
        error && (retrying ? "bg-warn" : "bg-destructive"),
        compact && "absolute top-[7px] right-[7px] size-1",
        compact && error && "top-[6px] right-[6px] size-2 ring-2 ring-sidebar",
      )}
    />
  );
}
