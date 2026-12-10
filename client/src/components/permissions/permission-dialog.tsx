import { Check, ShieldCheck, X } from "lucide-react";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { PermissionId } from "../../../../server/src/contract/permissions.ts";
import { usePermissions } from "../../hooks/use-permissions.ts";
import { useT } from "../../i18n/use-t.ts";
import { Tip } from "../tooltip.tsx";
import { PERMISSION_ICONS, PermissionState } from "./permission-meta.tsx";

/** 允许了之后停多久再自己关：让主人看见那个勾 */
const CLOSE_AFTER_MS = 900;

/**
 * 缺权限时的申请弹窗（product.md 第 62 条）：功能要用某个权限而它没开时，主进程推 permissions.needed，
 * 客户端弹这个：哪一样、拿来做什么、去哪儿开。「去授权」和设置里那个按钮一样；
 * 主人在系统设置里开了、回到 Deskmate，状态变成已允许，这里打个勾自己关掉。
 */
export function PermissionDialog({ id, onClose }: { id: PermissionId | undefined; onClose(): void }) {
  const { t } = useT();
  const { items, request } = usePermissions();
  const status = items.find((i) => i.id === id)?.status ?? "unknown";
  const granted = status === "granted";

  useEffect(() => {
    if (!id || !granted) return;
    const timer = setTimeout(onClose, CLOSE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [id, granted, onClose]);

  const name = id ? t(`settings:permissions.${id}.name`) : "";
  return (
    <Dialog open={id !== undefined} onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent showCloseButton={false} className="max-w-[380px] gap-4 p-5">
        <div className="flex items-start gap-3.5">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary [&_svg]:size-5">
            {granted ? <Check /> : id ? PERMISSION_ICONS[id] : null}
          </span>
          <div className="flex min-w-0 flex-col gap-1.5">
            <DialogTitle className="text-title leading-snug">
              {t("settings:permissions.dialog.title", { name })}
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed">
              {id ? t(`settings:permissions.${id}.why`) : ""}
            </DialogDescription>
            <p className="text-xs leading-relaxed text-muted-foreground">{t("settings:permissions.dialog.how")}</p>
            <PermissionState status={status} />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <Tip label={t("settings:permissions.dialog.later")}>
            <Button
              variant="secondary"
              size="icon"
              aria-label={t("settings:permissions.dialog.later")}
              onClick={onClose}
              className="dm-touch-target rounded-lg"
            >
              <X />
            </Button>
          </Tip>
          <Tip label={t("settings:permissions.grant")}>
            <Button
              size="icon"
              aria-label={t("settings:permissions.grant")}
              disabled={granted || !id}
              onClick={() => id && request(id)}
              className="dm-touch-target rounded-lg"
            >
              <ShieldCheck />
            </Button>
          </Tip>
        </div>
      </DialogContent>
    </Dialog>
  );
}
