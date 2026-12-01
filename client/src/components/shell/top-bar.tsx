import { PanelLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "../../i18n/use-t.ts";
import { useShell } from "./shell-context.ts";

/**
 * 顶部栏：一整条横贯窗口，在版面后面，空白处能拖着挪窗口（product.md 第 56 条）。
 * 贴顶那一排分组的标签栏不铺底，透出这一条，分组之间的缝在顶部栏里看不出来（dockview.css）。
 */
export function TopBarBackground() {
  return (
    <div className="dm-topbar absolute inset-x-0 top-0 h-11 bg-background shadow-[inset_0_-1px_0_var(--border)]" />
  );
}

/**
 * 顶部栏最左边固定的按钮：紧挨着红绿灯（--lights = 86），菜单换哪一档都不挪。
 * 必须排在版面后面渲染：拖窗口的区域按页面里的先后算，后面的盖前面的；排在前面的话，
 * 菜单变窄后伸到它底下的页签栏（可拖窗口）会把它盖掉，点了没反应（用户 2026-12-01 截图）。
 */
export function TopBarButtons() {
  const { t } = useT();
  const { toggleMenu } = useShell();
  return (
    <div className="dm-topbar-fixed absolute top-2 left-[86px] z-30">
      <Button
        variant="ghost"
        size="icon-sm"
        className="text-muted-foreground"
        title={t("shell:toggleMenu")}
        aria-label={t("shell:toggleMenu")}
        onClick={toggleMenu}
      >
        <PanelLeft />
      </Button>
    </div>
  );
}
