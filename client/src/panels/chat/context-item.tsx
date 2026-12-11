import { ChevronRight, Clock, Layers } from "lucide-react";
import { memo, useState } from "react";
import { cn } from "@/lib/utils";
import type { ContextSource } from "../../../../server/src/contract/chat/events.ts";
import { Collapse } from "../../components/collapse.tsx";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginIcon } from "../../plugins/plugin-icons.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { contextHasDetails } from "./tool-views.ts";

/**
 * 开场带入上下文标记（adr-027 §5.1、§9.1）：
 * 插件在第一轮带给 agent 的背景只画成一个小标记（「带入记忆 3 条」；超时的写「没赶上」），
 * 点开列出条目标题，不显示原文（事件里本来就没存）。内核不认识具体插件，按 plugin id 现查插件名和图标。
 */

export const ContextItem = memo(function ContextItem({ sources }: { sources: readonly ContextSource[] }) {
  const { t } = useT();
  const { plugins } = usePlugins();
  const [open, setOpen] = useState(false);

  if (sources.length === 0) return null;

  const nameOf = (pluginId: string) => {
    const installed = plugins.find((p) => p.manifest.id === pluginId);
    return installed ? t(pluginTextKey.name(pluginId)) : pluginId;
  };

  const singlePlugin = sources.length === 1 ? sources[0]?.plugin : undefined;
  const singleManifest = singlePlugin ? plugins.find((p) => p.manifest.id === singlePlugin)?.manifest : undefined;
  const iconName = singleManifest?.menu[0]?.icon ?? singleManifest?.views?.[0]?.icon;
  const allLate = sources.every((s) => s.late === true);
  const Icon = allLate ? Clock : iconName ? pluginIcon(iconName) : Layers;

  const summary = sources
    .map((s) => {
      const name = nameOf(s.plugin);
      if (s.late) return t("chat:context.late", { name });
      if (s.items.length > 0) return t("chat:context.items", { name, count: s.items.length });
      return t("chat:context.brought", { name });
    })
    .join(" · ");

  const expandable = contextHasDetails(sources);

  return (
    <div className="min-w-0" data-context-item="">
      <button
        type="button"
        disabled={!expandable}
        aria-expanded={expandable ? open : undefined}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "dm-press-row flex h-7 max-w-full items-center gap-1.5 rounded-md px-1.5 text-left text-xs text-muted-foreground outline-none enabled:cursor-pointer enabled:hover:bg-secondary/60 enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          allLate && "text-warn",
        )}
      >
        <Icon aria-hidden className="size-3.5 shrink-0 opacity-75" />
        <span className="min-w-0 truncate">{summary}</span>
        {expandable ? (
          <ChevronRight
            aria-hidden
            className={cn("size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)", open && "rotate-90")}
          />
        ) : null}
      </button>

      {expandable ? (
        <Collapse open={open}>
          <div className="pt-1 pl-6">
            <div className="flex flex-col gap-2 rounded-lg bg-secondary/35 px-3 py-2 ring-1 ring-border/70">
              {sources.map((s) => {
                const name = nameOf(s.plugin);
                return (
                  <div key={s.plugin} className="flex flex-col gap-1">
                    {sources.length > 1 ? (
                      <div className="text-2xs font-medium text-muted-foreground">{name}</div>
                    ) : null}
                    {s.late ? (
                      <div className="flex items-center gap-1.5 text-caption text-warn">
                        <Clock className="size-3 shrink-0" aria-hidden />
                        <span>{t("chat:context.lateDetail")}</span>
                      </div>
                    ) : (
                      <ul className="m-0 flex list-none flex-col gap-1 p-0">
                        {s.items.map((entry) => (
                          <li
                            key={entry.id}
                            className="flex items-baseline gap-2 text-xs text-foreground/90 select-text"
                          >
                            <span
                              aria-hidden
                              className="size-1 shrink-0 translate-y-[-2px] rounded-full bg-muted-foreground/60"
                            />
                            <span className="min-w-0 break-words">{entry.title}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </Collapse>
      ) : null}
    </div>
  );
});
