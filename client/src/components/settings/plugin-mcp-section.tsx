import { ArrowRight, ChevronRight, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { McpServerView } from "../../../../server/src/contract/mcp.ts";
import { useT } from "../../i18n/use-t.ts";
import { Tip } from "../tooltip.tsx";

interface PluginMcpSectionProps {
  servers: readonly McpServerView[];
  onOpenMcp(serverId?: string): void;
}

/**
 * 单个插件设置子菜单里的「提供的 MCP」只读清单（docs/adr-016 §7）：
 * 列出此插件提供的每个 MCP 服务的名字、工具数与开关状态，点图标按钮或行跳到「设置 → MCP」统一管理；
 * 开关只在「设置 → MCP」那一处，这里只看不改。
 */
export function PluginMcpSection({ servers, onOpenMcp }: PluginMcpSectionProps) {
  const { t } = useT();
  if (servers.length === 0) return null;

  const openSettingsLabel = t("plugins:mcp.openSettings");

  return (
    <div className="flex flex-col gap-2.5 rounded-lg bg-secondary/45 px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-center gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/14 text-primary">
          <Plug className="size-3.5" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="text-xs font-semibold text-foreground">{t("plugins:mcp.title")}</b>
          <small className="text-caption leading-snug text-muted-foreground">{t("plugins:mcp.note")}</small>
        </div>
        <Tip label={openSettingsLabel}>
          <Button
            variant="secondary"
            size="icon-sm"
            aria-label={openSettingsLabel}
            onClick={() => onOpenMcp(servers[0]?.id)}
            className="dm-touch-target rounded-md"
          >
            <ArrowRight />
          </Button>
        </Tip>
      </div>

      <div className="flex flex-col divide-y divide-border/70 border-t border-border/70 pt-1">
        {servers.map((server) => {
          const rowLabel = t("plugins:mcp.openServer", { name: server.name });
          return (
            <Tip key={server.id} label={rowLabel}>
              <button
                type="button"
                aria-label={rowLabel}
                onClick={() => onOpenMcp(server.id)}
                className="dm-press-row group flex items-center gap-2.5 rounded-md px-1 py-2 text-left outline-none first:mt-0.5 hover:bg-secondary/70 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <i
                  aria-hidden
                  className={cn(
                    "size-1.5 shrink-0 rounded-full",
                    !server.enabled
                      ? "bg-muted-foreground/45"
                      : server.status === "error"
                        ? "bg-destructive"
                        : server.status === "ready"
                          ? "bg-ok"
                          : "bg-warn",
                  )}
                />
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{server.name}</span>
                <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                  {t("plugins:mcp.tools", { count: server.tools.length })}
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-2 py-0.5 text-2xs font-medium",
                    server.enabled ? "bg-secondary text-foreground" : "bg-secondary/60 text-muted-foreground",
                  )}
                >
                  {t(server.enabled ? "plugins:mcp.on" : "plugins:mcp.off")}
                </span>
                <ChevronRight
                  aria-hidden
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-1) group-hover:translate-x-0.5 group-hover:text-foreground"
                />
              </button>
            </Tip>
          );
        })}
      </div>
    </div>
  );
}
