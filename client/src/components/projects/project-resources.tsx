import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, RotateCw } from "lucide-react";
import { useCallback } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { ProjectResourceGroup } from "../../../../server/src/contract/resources.ts";
import { listResources, saveResources } from "../../api/resources.ts";
import { useAction } from "../../hooks/use-action.ts";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { pluginPanelId } from "../../plugins/plugin-panels.ts";
import { useOpenPanel } from "../shell/shell-context.ts";
import { Tip } from "../tooltip.tsx";
import { Group, Row } from "./parts.tsx";

const iconButton =
  "dm-press-icon grid size-7 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

/**
 * 项目设置里的「资源」（adr-032 §4、product.md 第 148 条）：插件报上来的资源（服务器、数据库、Redis……）
 * 一个插件一组，逐个勾这个项目能用哪些；没勾的，这个项目的对话和 AI 看不见。
 * 资源本身在插件页里加和改，这里只勾选；点「在插件页里管理」先关掉对话框（onLeave）再开插件页。
 */
export function ProjectResources({ project, onLeave }: { project: string; onLeave?(): void }) {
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
  const title = t("plugins:resources.title");

  if (isError)
    return (
      <Group title={title}>
        <Row name={t("plugins:resources.loadFailed")} last>
          <Tip label={t("plugins:resources.retry")}>
            <button
              type="button"
              aria-label={t("plugins:resources.retry")}
              onClick={() => void refetch()}
              className={iconButton}
            >
              <RotateCw className={cn("size-3.5", isFetching && "animate-spin")} aria-hidden />
            </button>
          </Tip>
        </Row>
      </Group>
    );
  if (!data)
    return (
      <Group title={title}>
        <div className="h-[52px]" aria-busy="true" />
      </Group>
    );
  if (data.length === 0)
    return (
      <Group title={title} note={t("plugins:resources.hint")}>
        <Row name={t("plugins:resources.empty")} note={t("plugins:resources.emptyHint")} last />
      </Group>
    );

  return (
    <>
      {data.map((group, i) => (
        <ResourceGroup
          key={group.plugin}
          title={data.length === 1 ? title : `${title} · ${group.pluginName}`}
          note={i === 0 ? t("plugins:resources.hint") : undefined}
          group={group}
          pending={save.pending}
          onChange={(ids) => void save.run(group.plugin, ids)}
          {...(onLeave ? { onLeave } : {})}
        />
      ))}
    </>
  );
}

function ResourceGroup({
  title,
  note,
  group,
  pending,
  onChange,
  onLeave,
}: {
  title: string;
  note: string | undefined;
  group: ProjectResourceGroup;
  pending: boolean;
  onChange(ids: string[]): void;
  onLeave?(): void;
}) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const { plugins } = usePlugins();
  const menu = plugins.find((p) => p.manifest.id === group.plugin)?.manifest.menu[0];
  const picked = new Set(group.selected);
  const toggle = (id: string, on: boolean) =>
    onChange(on ? [...group.selected, id] : group.selected.filter((x) => x !== id));

  const action = (
    <div className="flex shrink-0 items-center gap-1">
      <span className="text-caption text-muted-foreground tabular-nums">
        {t("plugins:resources.count", { picked: picked.size, total: group.items.length })}
      </span>
      {menu ? (
        <Tip label={t("plugins:resources.manage")}>
          <button
            type="button"
            aria-label={t("plugins:resources.manage")}
            onClick={() => {
              onLeave?.();
              openPanel(pluginPanelId(group.plugin, menu.id));
            }}
            className={iconButton}
          >
            <ExternalLink className="size-3.5" aria-hidden />
          </button>
        </Tip>
      ) : null}
    </div>
  );

  return (
    <Group title={title} {...(note ? { note } : {})} action={action}>
      {group.items.length === 0 ? (
        <Row name={t("plugins:resources.none")} last />
      ) : (
        group.items.map((item, i) => (
          <Row
            key={item.id}
            name={item.name}
            {...(item.note ? { note: item.note } : {})}
            last={i === group.items.length - 1}
          >
            <span className="shrink-0 rounded-sm bg-secondary/80 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
              {item.kind}
            </span>
            <Switch
              size="sm"
              checked={picked.has(item.id)}
              disabled={pending}
              aria-label={t("plugins:resources.toggle", { name: item.name })}
              onCheckedChange={(on) => toggle(item.id, on)}
            />
          </Row>
        ))
      )}
    </Group>
  );
}
