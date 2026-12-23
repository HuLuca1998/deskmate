import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronsUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import type { Project } from "../../../../server/src/contract/chat/views.ts";
import * as api from "../../api/projects.ts";
import { useAction } from "../../hooks/use-action.ts";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { LoadFailed } from "../load-failed.tsx";
import { KeptSpaces } from "./kept-spaces.tsx";
import { Group, Row, useProjectSaved } from "./parts.tsx";
import { ProjectResources } from "./project-resources.tsx";
import { ProjectVars } from "./project-vars.tsx";

/**
 * 项目设置（product.md 第 147 条、adr-031）：工作区（新对话开不开、从哪个基础分支开）、环境变量（值只写不读）、
 * 留着的工作区。项目菜单的「⋯ → 项目设置」打开。
 */

function SpaceGroup({ project }: { project: Project }) {
  const { t } = useT();
  const saved = useProjectSaved();
  const qc = useQueryClient();
  const branches = useQuery({ queryKey: qk.projectBranches(project.id), queryFn: () => api.listBranches(project.id) });
  const toggle = useAction(api.saveWorktree);
  const base = useAction(api.saveBase);
  const b = branches.data;
  if (!b && branches.isError)
    return (
      <Group title={t("shell:projects.space.title")}>
        <LoadFailed inline onRetry={() => void branches.refetch()} busy={branches.isFetching} />
      </Group>
    );
  if (!b)
    return (
      <Group title={t("shell:projects.space.title")}>{<Row name={t("shell:projects.space.loading")} last />}</Group>
    );
  if (!b.repo)
    return (
      <Group title={t("shell:projects.space.title")}>
        <p data-project-not-repo="" className="m-0 py-3 text-xs leading-[1.45] text-muted-foreground">
          {t("shell:projects.space.notRepo")}
        </p>
      </Group>
    );
  const on = project.worktree !== false;
  const follow = b.remoteDefault
    ? t("shell:projects.space.followRemote", { name: b.remoteDefault })
    : t("shell:projects.space.followRemoteUnknown");
  const current = project.base ?? "";
  const choose = (v: string) =>
    void base.run(project.id, v === "" ? null : v).then((p) => {
      saved(p);
      void qc.invalidateQueries({ queryKey: qk.projectBranches(project.id) });
    });
  const label = t("shell:projects.space.chooseBase");
  return (
    <Group title={t("shell:projects.space.title")}>
      <Row name={t("shell:projects.space.toggle")} note={t("shell:projects.space.toggleNote")}>
        <Switch
          data-project-worktree=""
          checked={on}
          disabled={toggle.pending}
          aria-label={t("shell:projects.space.toggle")}
          onCheckedChange={(v) => void toggle.run(project.id, v).then(saved)}
        />
      </Row>
      <Row name={t("shell:projects.space.base")} note={t("shell:projects.space.baseNote")} last>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="secondary"
                size="sm"
                data-project-base=""
                aria-label={label}
                disabled={base.pending}
                className="max-w-[45%] min-w-0 justify-between gap-1.5 font-mono"
              />
            }
          >
            <span className="truncate">{project.base ?? b.remoteDefault ?? "—"}</span>
            <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-72 w-64">
            <DropdownMenuRadioGroup value={current} onValueChange={(v) => choose(String(v))}>
              <DropdownMenuRadioItem value="" closeOnClick>
                {follow}
              </DropdownMenuRadioItem>
              <DropdownMenuSeparator />
              {b.branches.map((name) => (
                <DropdownMenuRadioItem key={name} value={name} closeOnClick className="font-mono">
                  {name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </Row>
    </Group>
  );
}

export function ProjectSettingsDialog({
  project,
  open,
  onClose,
}: {
  project: Project;
  open: boolean;
  onClose(): void;
}) {
  const { t } = useT();
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent data-project-settings="" className="max-h-[min(86vh,760px)] gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="px-6 pt-6 pb-4">
          <DialogTitle>{t("shell:projects.settingsTitle", { name: project.name })}</DialogTitle>
          <DialogDescription>{t("shell:projects.settingsNote")}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-col gap-6 overflow-y-auto px-6 pb-6">
          <SpaceGroup project={project} />
          <ProjectVars project={project} />
          <ProjectResources project={project.id} onLeave={onClose} />
          <KeptSpaces project={project} />
        </div>
      </DialogContent>
    </Dialog>
  );
}
