import { PlugZap } from "lucide-react";
import type { CSSProperties } from "react";
import { i18n } from "../i18n/index.ts";
import { useT } from "../i18n/use-t.ts";
import type { HomeItem } from "../panels/home/grid.ts";
import { pluginTextKey } from "../plugins/plugin-text.ts";
import { RemoveBadge } from "./remove-badge.tsx";

/**
 * 摆法里认不出的组件（插件被停用、卸掉了）：位置留着，画成一块淡的虚线格子，写「已停用」和插件的名字
 * （adr-009 §5）。插件再打开时那一格原样回来。编辑时左上角也有减号，主人可以自己拿掉。
 */
export function MissingTile({ item, onRemove, leaving }: { item: HomeItem; onRemove?: () => void; leaving?: boolean }) {
  const { t } = useT();
  const plugin = item.widget.slice(0, item.widget.indexOf("."));
  const nameKey = pluginTextKey.name(plugin);
  const name = i18n.exists(nameKey) ? t(nameKey) : plugin;
  const style = {
    gridColumn: `${item.x + 1} / span ${item.w}`,
    gridRow: `${item.y + 1} / span ${item.h}`,
  } as CSSProperties;
  const label = t("common:disabledWidget", { name });
  return (
    <section
      data-key={item.key}
      data-missing=""
      aria-label={label}
      title={label}
      className="relative flex min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-tile border border-dashed border-foreground/20 px-2 text-[11px] text-muted-foreground opacity-70"
      style={style}
    >
      <PlugZap className="size-3.5 shrink-0" aria-hidden />
      {item.h > 1 || item.w > 1 ? <span className="truncate">{label}</span> : null}
      {onRemove ? (
        <RemoveBadge label={t("shell:home.remove", { name: label })} leaving={leaving} onRemove={onRemove} />
      ) : null}
    </section>
  );
}
