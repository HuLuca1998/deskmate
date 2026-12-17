import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Box, Database, ExternalLink, Layers, PackageOpen, RotateCw, Server } from "lucide-react";
import { useCallback } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { ProjectResourceGroup, ResourceItem } from "../../../../server/src/contract/resources.ts";
import { listResources, saveResources } from "../../api/resources.ts";
import { useAction } from "../../hooks/use-action.ts";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { pluginPanelId } from "../../plugins/plugin-panels.ts";
import { useOpenPanel } from "../shell/shell-context.ts";
import { Tip } from "../tooltip.tsx";

/** 资源种类的图标：插件自己定种类，认得的给专门的图标，别的用盒子 */
const KIND_ICON: Record<string, typeof Server> = {
  server: Server,
  mysql: Database,
  postgres: Database,
  database: Database,
  redis: Layers,
};

/**
 * 项目设置里的「资源」一节（adr-032 §4、product.md 第 148 条）：插件报上来的资源（服务器、数据库、Redis……）
 * 按插件分组，逐个勾这个项目能用哪些。没勾的，这个项目的对话和 AI 看不见。
 * 节标题和外框由项目设置页画；这里宽度跟父容器走，自带空状态。
 */
export function ProjectResources({ project }: { project: string }) {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { data, isError, refetch, isFetching } = useQuery({
    queryKey: qk.resources(project),
    queryFn: () => listResources(project),
  });
  const save = useAction(
    useCallback(
      async (plugin: string, ids: string[]) => {
        const next = await saveResources(project, plugin, ids);
        queryClient.setQueryData(qk.resources(project), next);
        return next;
      },
      [project, queryClient],
    ),
  );

  if (isError)
    return (
      <div className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
        <span>{t("plugins:resources.loadFailed")}</span>
        <Tip label={t("plugins:resources.retry")}>
          <button
            type="button"
            aria-label={t("plugins:resources.retry")}
            onClick={() => void refetch()}
            className="dm-press-icon grid size-7 place-items-center rounded-sm outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <RotateCw className={cn("size-3.5", isFetching && "animate-spin")} aria-hidden />
          </button>
        </Tip>
      </div>
    );
  if (!data) return <div className="h-16" aria-busy="true" />;
  if (data.length === 0)
    return (
      <div className="flex items-start gap-3 py-3">
        <PackageOpen className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <div className="flex min-w-0 flex-col gap-0.5">
          <b className="text-body font-medium text-foreground">{t("plugins:resources.empty")}</b>
          <small className="text-xs leading-[1.45] text-muted-foreground">{t("plugins:resources.emptyHint")}</small>
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-3">
      <small className="text-xs leading-[1.45] text-muted-foreground">{t("plugins:resources.hint")}</small>
      {data.map((group) => (
        <ResourceGroup
          key={group.plugin}
          group={group}
          pending={save.pending}
          onChange={(ids) => void save.run(group.plugin, ids)}
        />
      ))}
    </div>
  );
}

function ResourceGroup({
  group,
  pending,
  onChange,
}: {
  group: ProjectResourceGroup;
  pending: boolean;
  onChange(ids: string[]): void;
}) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const { plugins } = usePlugins();
  const menu = plugins.find((p) => p.manifest.id === group.plugin)?.manifest.menu[0];
  const picked = new Set(group.selected);
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...group.selected, id] : group.selected.filter((x) => x !== id));

  return (
    <section className="flex flex-col rounded-md bg-(--tile-surface,var(--card)) shadow-(--shadow-tile,0_0_0_1px_var(--border))">
      <header className="flex min-h-10 items-center gap-2 px-3 shadow-[inset_0_-1px_0_var(--border)]">
        <b className="min-w-0 flex-1 truncate text-body font-medium text-foreground">{group.pluginName}</b>
        <span className="shrink-0 text-caption text-muted-foreground tabular-nums">
          {t("plugins:resources.count", { picked: picked.size, total: group.items.length })}
        </span>
        {menu ? (
          <Tip label={t("plugins:resources.manage")}>
            <button
              type="button"
              aria-label={t("plugins:resources.manage")}
              onClick={() => openPanel(pluginPanelId(group.plugin, menu.id))}
              className="dm-press-icon grid size-7 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ExternalLink className="size-3.5" aria-hidden />
            </button>
          </Tip>
        ) : null}
      </header>
      {group.items.length === 0 ? (
        <p className="m-0 px-3 py-3 text-xs text-muted-foreground">{t("plugins:resources.none")}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {group.items.map((item, i) => (
            <ResourceRow
              key={item.id}
              item={item}
              on={picked.has(item.id)}
              last={i === group.items.length - 1}
              pending={pending}
              onToggle={(on) => toggle(item.id, on)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ResourceRow({
  item,
  on,
  last,
  pending,
  onToggle,
}: {
  item: ResourceItem;
  on: boolean;
  last: boolean;
  pending: boolean;
  onToggle(on: boolean): void;
}) {
  const { t } = useT();
  const Icon = KIND_ICON[item.kind] ?? Box;
  return (
    <li className={cn("flex min-h-11 items-center gap-3 px-3 py-2", !last && "shadow-[inset_0_-1px_0_var(--border)]")}>
      <Icon className={cn("size-4 shrink-0", on ? "text-foreground" : "text-muted-foreground")} aria-hidden />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body text-foreground">{item.name}</span>
        {item.note ? <small className="truncate text-caption text-muted-foreground">{item.note}</small> : null}
      </div>
      <span className="shrink-0 rounded-sm bg-secondary/80 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
        {item.kind}
      </span>
      <Switch
        size="sm"
        checked={on}
        disabled={pending}
        aria-label={t("plugins:resources.toggle", { name: item.name })}
        onCheckedChange={onToggle}
      />
    </li>
  );
}
