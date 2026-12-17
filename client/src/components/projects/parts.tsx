import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback } from "react";
import { cn } from "@/lib/utils";
import type { Project } from "../../../../server/src/contract/chat/views.ts";
import { qk } from "../../lib/query-keys.ts";

/** 项目设置里几组共用的小件（project-settings.tsx） */

/** 一组：小标题 + 圆角卡片（和设置对话框同一个样子） */
export function Group({
  title,
  note,
  action,
  children,
}: {
  title: string;
  note?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-end justify-between gap-3 px-1">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="m-0 text-xs font-medium text-muted-foreground">{title}</h3>
          {note ? <p className="m-0 text-xs leading-[1.45] text-muted-foreground/90">{note}</p> : null}
        </div>
        {action}
      </div>
      <div className="rounded-xl bg-group px-4 shadow-[inset_0_0_0_1px_var(--group-ring)]">{children}</div>
    </section>
  );
}

/** 一行：左名字和说明，右控件；最后一行不画底线 */
export function Row({
  name,
  note,
  children,
  last,
}: {
  name: string;
  note?: string;
  children?: ReactNode;
  last?: boolean;
}) {
  return (
    <div className={cn("flex min-h-[52px] items-center gap-5 py-3", !last && "shadow-[inset_0_-1px_0_var(--border)]")}>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <b className="text-body font-medium text-foreground">{name}</b>
        {note ? <small className="text-xs leading-[1.45] text-muted-foreground">{note}</small> : null}
      </div>
      {children}
    </div>
  );
}

/** 改了项目：把新的那份写回项目清单的缓存 */
export function useProjectSaved() {
  const qc = useQueryClient();
  return useCallback(
    (p: Project | undefined) => {
      if (!p) return;
      qc.setQueryData<Project[]>(qk.projects, (list) => list?.map((x) => (x.id === p.id ? p : x)));
    },
    [qc],
  );
}
