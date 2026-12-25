import { Check, Copy, LoaderCircle, Plug, Radio, Trash2, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { type ManagerView, TIERS, type Tier } from "../../../../server/src/contract/jobs.ts";
import { Segmented, type SegOption } from "../../components/settings/segmented.tsx";
import { ConfirmDialog } from "../../components/shell/project-menu-dialogs.tsx";
import { TipButton } from "../../components/tooltip.tsx";
import { useProjects } from "../../hooks/use-chat.ts";
import { useCopied } from "../../hooks/use-copied.ts";
import type { useJobs } from "../../hooks/use-jobs.ts";
import { useT } from "../../i18n/use-t.ts";
import { shortDuration } from "./jobs-view.ts";

/**
 * 「外部派遣」里的连接（adr-036 §4.1、§12）：主人发一个连接给本机的 Claude Code，
 * 定它属于哪个项目、权限上限；复制给 Claude Code 的命令和挂监视的命令；撤掉。
 */

type Jobs = ReturnType<typeof useJobs>;

function CopyButton({ text, label, icon, data }: { text: string; label: string; icon: React.ReactNode; data: string }) {
  const { copied, copy } = useCopied(1600);
  return (
    <TipButton
      label={label}
      type="button"
      variant="ghost"
      size="icon-sm"
      data-copy={data}
      onClick={() => copy(text)}
      className="rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
    >
      {copied ? <Check className="text-ok" /> : icon}
    </TipButton>
  );
}

export function useTierOptions(): SegOption<Tier>[] {
  const { t } = useT();
  return TIERS.map((tier) => ({ value: tier, label: t(`dispatch:jobs.tier.${tier}`) }));
}

function ManagerRow({ m, jobs, now }: { m: ManagerView; jobs: Jobs; now: number }) {
  const { t } = useT();
  const projects = useProjects();
  const tiers = useTierOptions();
  const [revoking, setRevoking] = useState(false);
  const [opening, setOpening] = useState(false);
  const project = projects?.find((p) => p.id === m.projectId);
  const seen = m.lastSeenAt ? shortDuration(now - m.lastSeenAt, t) : undefined;
  return (
    <div
      data-manager={m.id}
      className="flex flex-col gap-2.5 rounded-xl bg-card p-3.5 shadow-tile ring-1 ring-inset ring-border @2xl:flex-row @2xl:items-center"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-secondary text-muted-foreground ring-1 ring-inset ring-border">
          <Plug className="size-4" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-medium text-foreground">{m.label}</span>
          <span className="truncate text-caption text-muted-foreground">
            {project?.name ?? m.projectId}
            {" · "}
            {seen ? t("dispatch:jobs.seenAgo", { ago: seen }) : t("dispatch:jobs.neverSeen")}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <Segmented
          label={t("dispatch:jobs.ceiling")}
          value={m.ceiling}
          options={tiers}
          // 调到「全放」先问一句：从此这个管理者派的活什么都不用问主人。往回收不用问
          onChange={(ceiling) =>
            ceiling === "full" && m.ceiling !== "full"
              ? setOpening(true)
              : void jobs.setCeiling.run({ id: m.id, ceiling })
          }
        />
        <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
        <CopyButton text={m.connect} label={t("dispatch:jobs.copyConnect")} icon={<Copy />} data="connect" />
        <CopyButton text={m.watch} label={t("dispatch:jobs.copyWatch")} icon={<Radio />} data="watch" />
        <TipButton
          label={t("dispatch:jobs.revoke")}
          type="button"
          variant="ghost"
          size="icon-sm"
          data-manager-revoke={m.id}
          onClick={() => setRevoking(true)}
          className="rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
        >
          <Trash2 />
        </TipButton>
      </div>
      <ConfirmDialog
        open={opening}
        pending={jobs.setCeiling.pending}
        title={t("dispatch:jobs.fullTitle", { name: m.label })}
        note={t("dispatch:jobs.fullNote")}
        confirm={t("dispatch:jobs.fullConfirm")}
        onClose={() => setOpening(false)}
        onConfirm={async () => {
          if ((await jobs.setCeiling.run({ id: m.id, ceiling: "full" })) !== undefined) setOpening(false);
        }}
      />
      <ConfirmDialog
        open={revoking}
        pending={jobs.revoke.pending}
        title={t("dispatch:jobs.revokeTitle", { name: m.label })}
        note={t("dispatch:jobs.revokeNote")}
        confirm={t("dispatch:jobs.revokeConfirm")}
        onClose={() => setRevoking(false)}
        onConfirm={async () => {
          if ((await jobs.revoke.run(m.id)) !== undefined) setRevoking(false);
        }}
      />
    </div>
  );
}

export function ManagerList({ jobs, now }: { jobs: Jobs; now: number }) {
  const managers = jobs.state?.managers ?? [];
  return (
    <div data-managers="" className="flex flex-col gap-2">
      {managers.map((m) => (
        <ManagerRow key={m.id} m={m} jobs={jobs} now={now} />
      ))}
    </div>
  );
}

/** 发一个新连接：选项目、权限上限、名字；发好了原地给出要贴进 Claude Code 的命令 */
export function ConnectDialog({ open, onClose, jobs }: { open: boolean; onClose(): void; jobs: Jobs }) {
  const { t } = useT();
  const id = useId();
  const projects = useProjects();
  const tiers = useTierOptions();
  const [projectId, setProjectId] = useState("");
  const [ceiling, setCeiling] = useState<Tier>("auto");
  const [label, setLabel] = useState("Claude Code");
  const [made, setMade] = useState<ManagerView>();
  const { copied, copy } = useCopied(1600);
  // 只在打开那一下清空：开着的时候项目清单被推送刷新，不能把刚生成的连接命令和填了一半的字冲掉
  useEffect(() => {
    if (!open) return;
    setMade(undefined);
    setCeiling("auto");
    setLabel("Claude Code");
  }, [open]);
  useEffect(() => {
    if (open) setProjectId((have) => have || projects?.[0]?.id || "");
  }, [open, projects]);
  const submit = async () => {
    const m = await jobs.connect.run({ projectId, ceiling, label: label.trim() || "Claude Code" });
    if (m) setMade(m);
  };
  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-connect-dialog=""
        className="flex max-h-[88dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        <DialogHeader className="shrink-0 border-b border-border px-4 py-3.5">
          <DialogTitle>{t(made ? "dispatch:jobs.connectedTitle" : "dispatch:jobs.connectTitle")}</DialogTitle>
        </DialogHeader>
        {made ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4">
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("dispatch:jobs.connectedNote")}</p>
            <pre
              data-connect-command=""
              className="m-0 max-h-40 overflow-auto rounded-lg bg-secondary/60 p-2.5 font-mono text-caption leading-relaxed whitespace-pre-wrap break-all text-foreground ring-1 ring-inset ring-border select-text"
            >
              {made.connect}
            </pre>
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("dispatch:jobs.connectedNext")}</p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4">
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("dispatch:jobs.connectIntro")}</p>
            <label htmlFor={`${id}-project`} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">{t("dispatch:jobs.project")}</span>
              <select
                id={`${id}-project`}
                data-connect-project=""
                value={projectId}
                onChange={(e) => setProjectId(e.currentTarget.value)}
                className="h-8 rounded-lg border border-input bg-transparent px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {(projects ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">{t("dispatch:jobs.ceiling")}</span>
              <Segmented
                label={t("dispatch:jobs.ceiling")}
                value={ceiling}
                options={tiers}
                onChange={(v) => setCeiling(v)}
              />
              <span className="text-caption leading-relaxed text-muted-foreground">
                {t(`dispatch:jobs.tierNote.${ceiling}`)}
              </span>
            </div>
            <label htmlFor={`${id}-label`} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground">{t("dispatch:jobs.label")}</span>
              <Input
                id={`${id}-label`}
                value={label}
                maxLength={80}
                onChange={(e) => setLabel(e.currentTarget.value)}
                onKeyDown={(e) => {
                  // 填完按回车就发连接，和别的表单弹窗一样
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && projectId && !jobs.connect.pending) {
                    e.preventDefault();
                    void submit();
                  }
                }}
              />
            </label>
            {projects !== undefined && projects.length === 0 ? (
              <p className="m-0 text-caption text-warn">{t("dispatch:jobs.noProjects")}</p>
            ) : null}
          </div>
        )}
        <DialogFooter className="m-0 shrink-0 border-t border-border bg-muted/40 px-4 py-3">
          {made ? (
            <>
              <TipButton
                label={t("dispatch:jobs.close")}
                type="button"
                variant="secondary"
                size="icon"
                onClick={onClose}
                className="rounded-lg"
              >
                <X />
              </TipButton>
              <TipButton
                label={t("dispatch:jobs.copyConnect")}
                type="button"
                size="icon"
                data-connect-copy=""
                onClick={() => copy(made.connect)}
                className="rounded-lg"
              >
                {copied ? <Check /> : <Copy />}
              </TipButton>
            </>
          ) : (
            <>
              <TipButton
                label={t("dispatch:jobs.cancel")}
                type="button"
                variant="secondary"
                size="icon"
                disabled={jobs.connect.pending}
                onClick={onClose}
                className="rounded-lg"
              >
                <X />
              </TipButton>
              <TipButton
                label={t("dispatch:jobs.connect")}
                type="button"
                size="icon"
                data-connect-submit=""
                disabled={!projectId || jobs.connect.pending}
                onClick={() => void submit()}
                className={cn("rounded-lg")}
              >
                {jobs.connect.pending ? <LoaderCircle className="animate-spin" /> : <Check />}
              </TipButton>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
