import { ExternalLink, ShieldCheck, ShieldHalf } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PERMISSION_IDS, type PermissionId } from "../../../../server/src/contract/permissions.ts";
import { usePermissions } from "../../hooks/use-permissions.ts";
import { useT } from "../../i18n/use-t.ts";
import { PERMISSION_ICONS, PermissionState } from "../permissions/permission-meta.tsx";
import { Tip } from "../tooltip.tsx";
import type { SettingItem, SettingsSection } from "./sections.ts";

/**
 * 设置里的「权限」（product.md 第 62 条）：每样一行，名字、用途、现在的状态；
 * 没允许的点「去授权」（还没问过的弹系统询问，问过的带去系统设置那一页），允许了的可以去系统设置里看。
 */
function PermissionControl({ id }: { id: PermissionId }) {
  const { t } = useT();
  const { items, request, openSettings } = usePermissions();
  const status = items.find((i) => i.id === id)?.status ?? "unknown";
  const granted = status === "granted";
  const label = t(granted || status === "unknown" ? "settings:permissions.open" : "settings:permissions.grant");
  return (
    <div className="flex items-center gap-3">
      <PermissionState status={status} />
      <Tip label={label}>
        <Button
          variant={granted || status === "unknown" ? "secondary" : "default"}
          size="icon-sm"
          aria-label={label}
          onClick={() => (granted || status === "unknown" ? openSettings(id) : request(id))}
          className="dm-touch-target rounded-md"
        >
          {granted || status === "unknown" ? <ExternalLink /> : <ShieldCheck />}
        </Button>
      </Tip>
    </div>
  );
}

const ITEMS: SettingItem[] = PERMISSION_IDS.map((id) => ({
  id: `permission-${id}`,
  name: `settings:permissions.${id}.name`,
  note: `settings:permissions.${id}.why`,
  control: () => <PermissionControl id={id} />,
}));

export const PERMISSIONS_SECTION: SettingsSection = {
  id: "permissions",
  title: "settings:section.permissions",
  icon: <ShieldHalf />,
  items: ITEMS,
};

export { PERMISSION_ICONS };
