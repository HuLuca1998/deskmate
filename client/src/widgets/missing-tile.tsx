import { LoaderCircle, PlugZap, TriangleAlert } from "lucide-react";
import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { Tip } from "../components/tooltip.tsx";
import { usePlugins } from "../hooks/use-plugins.ts";
import { i18n } from "../i18n/index.ts";
import { useT } from "../i18n/use-t.ts";
import type { HomeItem } from "../panels/home/grid.ts";
import { classifyPluginError } from "../plugins/plugin-error.ts";
import { isErrored } from "../plugins/plugin-panels.ts";
import { pluginTextKey } from "../plugins/plugin-text.ts";
import { RemoveBadge } from "./remove-badge.tsx";

/**
 * 摆法里认不出的组件（插件被停用、卸载，或开着但出错）：位置留着，画成一块淡的虚线格子
 * （adr-009 §5）。插件是出错态时不再误标成「已停用」，而是区分「正在重启」与「出错了」。
 * 插件恢复时那一格原样回来；编辑时左上角也有减号，主人可以自己拿掉。
 */
export function MissingTile({ item, onRemove, leaving }: { item: HomeItem; onRemove?: () => void; leaving?: boolean }) {
  const { t } = useT();
  const { plugins } = usePlugins();
  const plugin = item.widget.slice(0, item.widget.indexOf("."));
  const info = plugins.find((p) => p.manifest.id === plugin);
  const errored = Boolean(info && isErrored(info));
  const retrying = errored && info?.retryAt !== undefined;
  const nameKey = pluginTextKey.name(plugin);
  const name = i18n.exists(nameKey) ? t(nameKey) : plugin;
  const style = {
    gridColumn: `${item.x + 1} / span ${item.w}`,
    gridRow: `${item.y + 1} / span ${item.h}`,
  } as CSSProperties;
  const label = errored
    ? t(retrying ? "plugins:error.widgetRetrying" : "plugins:error.widgetError", { name })
    : t("common:disabledWidget", { name });
  const tooltip = errored ? `${label} · ${t(`plugins:error.reason.${classifyPluginError(info?.error)}`)}` : label;
  return (
    <Tip label={onRemove ? undefined : tooltip}>
      <section
        data-key={item.key}
        data-missing=""
        data-plugin-error={errored ? (retrying ? "retrying" : "stopped") : undefined}
        aria-label={label}
        className={cn(
          "relative flex min-w-0 items-center justify-center gap-1.5 overflow-hidden rounded-tile border border-dashed px-2 text-caption",
          errored
            ? retrying
              ? "border-warn/40 bg-warn/8 text-foreground"
              : "border-destructive/40 bg-destructive/8 text-foreground"
            : "border-foreground/20 text-muted-foreground opacity-70",
        )}
        style={style}
      >
        {errored ? (
          retrying ? (
            <LoaderCircle className="size-3.5 shrink-0 animate-spin text-warn" aria-hidden />
          ) : (
            <TriangleAlert className="size-3.5 shrink-0 text-destructive" aria-hidden />
          )
        ) : (
          <PlugZap className="size-3.5 shrink-0" aria-hidden />
        )}
        {item.h > 1 || item.w > 1 ? <span className="truncate">{label}</span> : null}
        {onRemove ? (
          <RemoveBadge label={t("shell:home.remove", { name: label })} leaving={leaving} onRemove={onRemove} />
        ) : null}
      </section>
    </Tip>
  );
}
