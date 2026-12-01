import { Accessibility, Bell, Mic, ScreenShare } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { PermissionId, PermissionStatus } from "../../../../server/src/contract/permissions.ts";
import { useT } from "../../i18n/use-t.ts";

/** 每样权限的图标（名字和用途是词条 settings:permissions.<id>.name / .why） */
export const PERMISSION_ICONS: Record<PermissionId, ReactNode> = {
  accessibility: <Accessibility />,
  screen: <ScreenShare />,
  microphone: <Mic />,
  notifications: <Bell />,
};

/** 状态：一个小圆点加一句话。颜色只用主题变量（ok、destructive、muted） */
export function PermissionState({ status }: { status: PermissionStatus }) {
  const { t } = useT();
  const tone =
    status === "granted"
      ? "bg-ok"
      : status === "denied" || status === "restricted"
        ? "bg-destructive"
        : "bg-muted-foreground/50";
  return (
    <span className="flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground">
      <i className={cn("size-1.5 rounded-full", tone)} aria-hidden />
      {t(`settings:permissions.status.${status}`)}
    </span>
  );
}
