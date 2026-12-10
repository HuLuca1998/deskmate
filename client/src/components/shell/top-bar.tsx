import { PanelLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import { Tip } from "../tooltip.tsx";
import { useShell } from "./shell-context.ts";

/**
 * 顶部栏：一整条横贯窗口，在版面后面，客户端里空白处能拖着挪窗口（product.md 第 56 条）；
 * 浏览器里不兼做窗口拖动区（docs/adr-024-web版与三种终端.md §3）。
 * 贴顶那一排分组的标签栏不铺底，透出这一条，分组之间的缝在顶部栏里看不出来（dockview.css）。
 */
export function TopBarBackground() {
  return (
    <div className="dm-topbar absolute inset-x-0 top-0 h-11 bg-background shadow-[inset_0_-1px_0_var(--border-strong)]" />
  );
}

/**
 * 顶部栏最左边固定的按钮：客户端紧挨着红绿灯（86px），浏览器里紧贴左缘（10px，不留红绿灯空白），
 * 菜单换哪一档都不挪。必须排在版面后面渲染：拖窗口的区域按页面里的先后算，后面的盖前面的。
 */
export function TopBarButtons() {
  const { t } = useT();
  const { toggleMenu } = useShell();
  return (
    <div
      data-topbar-buttons=""
      className={cn("dm-topbar-fixed absolute top-2 z-30", isDesktop ? "left-[86px]" : "left-2.5")}
    >
      <Tip label={t("shell:toggleMenu")} side="bottom">
        <Button
          variant="ghost"
          size="icon-sm"
          className="dm-touch-target text-muted-foreground"
          aria-label={t("shell:toggleMenu")}
          onClick={toggleMenu}
        >
          <PanelLeft />
        </Button>
      </Tip>
    </div>
  );
}
