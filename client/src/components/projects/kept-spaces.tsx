import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, RefreshCw, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { KeptSpace, Project } from "../../../../server/src/contract/chat/views.ts";
import * as api from "../../api/projects.ts";
import { useAction } from "../../hooks/use-action.ts";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { LoadFailed } from "../load-failed.tsx";
import { Tip, TipButton } from "../tooltip.tsx";
import { Group } from "./parts.tsx";
import { sizeText } from "./size-text.ts";

/**
 * 留着的工作区（product.md 第 147 条「干净才自动清」、adr-031 §5）：归档或删掉的对话没能自动清的工作区。
 * 每个写明为什么留着、占多大；删之前先摊开会丢的文件和提交，主人点了写字的「删除」才强删。
 */

const ICON = "rounded-lg";

function KeptRow({ project, k, last }: { project: Project; k: KeptSpace; last: boolean }) {
  const { t } = useT();
  const qc = useQueryClient();
  const del = useAction(api.deleteKeptSpace);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const branch = k.branch ?? k.dir.split("/").pop() ?? k.dir;
  const remove = t("shell:projects.kept.delete");
  const details = t(open ? "shell:projects.kept.hideDetails" : "shell:projects.kept.details");
  const lossy = k.changes.length > 0 || k.commits.length > 0;
  return (
    <div
      data-kept-space={k.dir}
      className={cn("flex flex-col gap-2 py-3", !last && "shadow-[inset_0_-1px_0_var(--border)]")}
    >
      <div className="flex min-h-7 items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <Tip label={k.dir}>
            <code className="truncate font-mono text-body font-medium text-foreground">{branch}</code>
          </Tip>
          <small className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <span className="truncate">
              {k.title?.trim() || t(k.session ? "chat:untitled" : "shell:projects.kept.deleted")}
            </span>
            <span aria-hidden>·</span>
            <span className={cn("shrink-0", k.state !== "clean" && "text-foreground")}>
              {t(`shell:projects.kept.${k.state}`)}
            </span>
            {k.sizeKb !== undefined ? (
              <>
                <span aria-hidden>·</span>
                <span className="shrink-0 tabular-nums">{sizeText(k.sizeKb)}</span>
              </>
            ) : null}
          </small>
        </div>
        {lossy ? (
          <TipButton
            label={details}
            variant="ghost"
            size="icon-sm"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className={ICON}
          >
            <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
          </TipButton>
        ) : null}
        <TipButton
          label={remove}
          variant="ghost"
          size="icon-sm"
          onClick={() => {
            setAsking(true);
            // 删之前先摊开会丢什么
            setOpen(true);
          }}
          className={ICON}
        >
          <Trash2 className="size-3.5" />
        </TipButton>
      </div>
      {open && lossy ? (
        <div className="flex flex-col gap-2 rounded-lg bg-secondary/60 px-3 py-2 text-xs">
          {k.changes.length > 0 ? (
            <div className="flex flex-col gap-1">
              <b className="font-medium text-muted-foreground">{t("shell:projects.kept.changes")}</b>
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0 font-mono">
                {k.changes.map((c) => (
                  <li key={c} className="truncate whitespace-pre text-foreground">
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {k.commits.length > 0 ? (
            <div className="flex flex-col gap-1">
              <b className="font-medium text-muted-foreground">{t("shell:projects.kept.commits")}</b>
              <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
                {k.commits.map((c, i) => (
                  // 提交标题可能重复，带上位置
                  // biome-ignore lint/suspicious/noArrayIndexKey: 只读列表，不重排
                  <li key={`${i}-${c}`} className="truncate text-foreground">
                    {c}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
      {asking ? (
        <div className="flex items-center justify-end gap-2 rounded-lg bg-destructive/5 px-3 py-2">
          <span className="min-w-0 flex-1 text-xs text-foreground">
            {t("shell:projects.kept.deleteAsk", { branch })}
          </span>
          <Button variant="secondary" size="sm" onClick={() => setAsking(false)} disabled={del.pending}>
            {t("shell:projects.kept.cancel")}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            data-kept-delete=""
            disabled={del.pending}
            onClick={() =>
              void del.run(project.id, k.dir).then((list) => {
                if (list) qc.setQueryData(qk.keptSpaces(project.id), list);
              })
            }
          >
            {t("shell:projects.kept.deleteConfirm")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function KeptSpaces({ project }: { project: Project }) {
  const { t } = useT();
  const kept = useQuery({
    queryKey: qk.keptSpaces(project.id),
    queryFn: () => api.listKeptSpaces(project.id),
    // 要拉远端、量磁盘：打开设置时查一次，不跟着窗口聚焦反复查
    refetchOnWindowFocus: false,
  });
  const list = kept.data ?? [];
  const refresh = t("shell:projects.kept.refresh");
  return (
    <Group
      title={t("shell:projects.kept.title")}
      note={t("shell:projects.kept.note")}
      action={
        <TipButton
          label={refresh}
          variant="ghost"
          size="icon-sm"
          disabled={kept.isFetching}
          onClick={() => void kept.refetch()}
          className={ICON}
        >
          <RefreshCw className={cn("size-3.5", kept.isFetching && "animate-spin")} />
        </TipButton>
      }
    >
      {kept.isError && !kept.data ? (
        <LoadFailed inline onRetry={() => void kept.refetch()} busy={kept.isFetching} />
      ) : kept.isPending ? (
        <p className="m-0 py-3 text-xs text-muted-foreground">{t("shell:projects.kept.loading")}</p>
      ) : list.length === 0 ? (
        <p data-kept-empty="" className="m-0 py-3 text-xs text-muted-foreground">
          {t("shell:projects.kept.empty")}
        </p>
      ) : (
        list.map((k, i) => <KeptRow key={k.dir} project={project} k={k} last={i === list.length - 1} />)
      )}
    </Group>
  );
}
