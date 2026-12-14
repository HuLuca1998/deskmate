import { AlertCircle, Ban, Check, ChevronRight, Clock, LoaderCircle, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import type { JobView } from "../../../../../server/src/contract/environment.ts";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Tip } from "../../tooltip.tsx";
import { envStore, useEnvStore } from "./env-store.ts";
import { lastLogLine } from "./env-view.ts";

/**
 * 「环境」页的任务确认框与后台任务列表（product.md 第 91 条，adr-018 §4）：
 * 装或更新前先展示 planJobs 算出的实际命令，主人点头后才起后台任务；
 * 任务列表展示实时状态、最后一行输出、可展开日志尾巴、错误信息与单条取消。
 */

/** 「先看命令」确认框：打开时请求 planJobs，展示要跑的命令与依赖顺序 */
export function ConfirmJobsDialog() {
  const { t, locale } = useT();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const { plan, run } = useEnvironment();
  const { confirm } = useEnvStore();
  const [jobs, setJobs] = useState<JobView[] | undefined>();
  // plan.run 每次渲染都是新的：放进 ref，只在换了一批请求时重新计算
  const planRef = useRef(plan.run);
  planRef.current = plan.run;

  useEffect(() => {
    setJobs(undefined);
    if (!confirm) return;
    let live = true;
    void planRef.current(confirm).then((got) => {
      if (!live) return;
      if (got) setJobs(got);
      else envStore.close();
    });
    return () => {
      live = false;
    };
  }, [confirm]);

  const names = new Map(jobs?.map((j) => [j.id, t(`settings:env.tool.${j.tool}.name`)]));
  const start = async () => {
    if (!confirm) return;
    if (await run.run(confirm)) {
      envStore.close();
      envStore.clear();
    }
  };

  return (
    <Dialog open={Boolean(confirm)} onOpenChange={(v) => !v && envStore.close()}>
      <DialogContent showCloseButton={false} className="sm:max-w-lg">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_24%,transparent)]">
              <Terminal className="size-4" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-col gap-0.5">
              <DialogTitle className="text-sm font-semibold">{t("settings:env.confirmTitle")}</DialogTitle>
              <DialogDescription className="text-xs">{t("settings:env.confirmNote")}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <ol className="m-0 flex max-h-72 list-none flex-col gap-2 overflow-y-auto p-0">
          {jobs ? (
            jobs.map((j, i) => (
              <li
                key={j.id}
                className="overflow-hidden rounded-xl bg-secondary/35 shadow-[inset_0_0_0_1px_var(--border)]"
              >
                <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-xs">
                  <span className="grid size-4.5 shrink-0 place-items-center rounded-full bg-background/85 font-mono text-2xs font-medium text-muted-foreground tabular-nums shadow-[inset_0_0_0_1px_var(--border)]">
                    {i + 1}
                  </span>
                  <b className="font-semibold text-foreground">{t(`settings:env.tool.${j.tool}.name`)}</b>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-2xs font-medium",
                      j.action === "install" ? "bg-primary/12 text-primary" : "bg-ok/12 text-ok",
                    )}
                  >
                    {t(`settings:env.action.${j.action}`)}
                  </span>
                  {j.after.length > 0 ? (
                    <span className="ml-auto inline-flex items-center gap-1 text-caption text-muted-foreground">
                      <Clock className="size-3 shrink-0" aria-hidden />
                      {t("settings:env.after", {
                        names: list.format(j.after.map((id) => names.get(id) ?? id)),
                      })}
                    </span>
                  ) : null}
                </div>
                <div className="flex items-start gap-2 border-t border-border/60 bg-background/65 px-3 py-2">
                  <span aria-hidden className="font-mono text-caption text-muted-foreground select-none">
                    $
                  </span>
                  <code className="font-mono text-caption leading-relaxed break-all text-foreground/90 select-text">
                    {j.command}
                  </code>
                </div>
              </li>
            ))
          ) : (
            <li className="flex items-center justify-center gap-2 rounded-xl bg-secondary/30 px-3 py-6 text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
              <span>{t("settings:env.planning")}</span>
            </li>
          )}
        </ol>

        <DialogFooter>
          <Button variant="secondary" onClick={() => envStore.close()} disabled={run.pending} className="rounded-lg">
            {t("settings:env.cancel")}
          </Button>
          {/* 执行本机安装/更新命令属于带系统副作用的最终确认，保留动词文字（product.md 第 124 条、adr-018 §4） */}
          <Button onClick={() => void start()} disabled={!jobs || run.pending} className="rounded-lg">
            {run.pending ? <LoaderCircle className="size-3.5 animate-spin" /> : null}
            {t("settings:env.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATE_ICON: Record<JobView["state"], React.ReactNode> = {
  queued: <Clock className="size-3.5 text-muted-foreground" />,
  running: <LoaderCircle className="size-3.5 animate-spin text-primary" />,
  done: <Check className="size-3.5 text-ok" />,
  failed: <AlertCircle className="size-3.5 text-destructive" />,
  cancelled: <Ban className="size-3.5 text-muted-foreground" />,
};

const STATE_PILL: Record<JobView["state"], string> = {
  queued: "bg-secondary text-muted-foreground",
  running: "bg-primary/12 text-primary",
  done: "bg-ok/12 text-ok",
  failed: "bg-destructive/12 text-destructive",
  cancelled: "bg-secondary text-muted-foreground",
};

function JobRow({ job, onCancel }: { job: JobView; onCancel(id: string): void }) {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  const name = t(`settings:env.tool.${job.tool}.name`);
  const live = job.state === "queued" || job.state === "running";
  const tail = lastLogLine(job.log);
  const hasFullLog = job.log.trim().includes("\n");
  const errorText =
    (job.state === "failed" || job.state === "cancelled") && job.error
      ? job.error === "dependency"
        ? t("settings:env.depFailed")
        : job.error
      : undefined;
  const toggleLabel = t(expanded ? "settings:env.collapseLog" : "settings:env.expandLog");

  return (
    <li className="flex flex-col gap-1.5 px-3.5 py-2.5">
      <div className="flex items-center gap-2.5">
        <span
          className="grid size-5 shrink-0 place-items-center"
          role="img"
          aria-label={t(`settings:env.job.${job.state}`)}
        >
          {STATE_ICON[job.state]}
        </span>
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5 text-xs">
          <b className="font-semibold text-foreground">{name}</b>
          <span className="text-muted-foreground">{t(`settings:env.action.${job.action}`)}</span>
          <span className={cn("rounded-full px-1.5 py-0.5 text-2xs font-medium", STATE_PILL[job.state])}>
            {t(`settings:env.job.${job.state}`)}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {hasFullLog ? (
            <Tip label={toggleLabel}>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={toggleLabel}
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
                className="dm-touch-target rounded-sm text-muted-foreground"
              >
                <ChevronRight
                  className={cn(
                    "transition-[transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft)",
                    expanded && "rotate-90",
                  )}
                />
              </Button>
            </Tip>
          ) : null}
          {live ? (
            <Tip label={t("settings:env.cancelJob", { name })}>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("settings:env.cancelJob", { name })}
                onClick={() => onCancel(job.id)}
                className="dm-touch-target rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
              >
                <X />
              </Button>
            </Tip>
          ) : null}
        </div>
      </div>

      {errorText ? (
        <div
          role={job.state === "failed" ? "alert" : "status"}
          className={cn(
            "ml-7.5 rounded-md px-2.5 py-1.5 text-caption leading-snug select-text",
            job.state === "failed" ? "bg-destructive/10 text-destructive" : "bg-secondary/60 text-muted-foreground",
          )}
        >
          {errorText}
        </div>
      ) : null}

      {expanded && hasFullLog ? (
        <pre className="m-0 ml-7.5 max-h-36 overflow-y-auto rounded-lg bg-background/80 px-2.5 py-2 font-mono text-caption leading-relaxed whitespace-pre-wrap break-all text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] select-text">
          {job.log.trim()}
        </pre>
      ) : (
        <Tip label={job.command}>
          <code className="ml-7.5 truncate rounded-md bg-secondary/45 px-2 py-1 font-mono text-caption text-muted-foreground">
            {tail || job.command}
          </code>
        </Tip>
      )}
    </li>
  );
}

/** 正在跑与刚跑完的一批任务 */
export function JobsPanel() {
  const { t } = useT();
  const { env, cancel } = useEnvironment();
  const jobs = env?.jobs ?? [];
  if (jobs.length === 0) return null;
  const activeCount = jobs.filter((j) => j.state === "queued" || j.state === "running").length;

  return (
    <section className="animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
      <div className="flex items-center justify-between gap-2 border-b border-border/65 bg-secondary/30 px-3.5 py-2">
        <span className="flex items-center gap-2 text-xs font-semibold text-foreground">
          {activeCount > 0 ? (
            <LoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden />
          ) : (
            <Terminal className="size-3.5 text-muted-foreground" aria-hidden />
          )}
          <span>{t("settings:env.jobsTitle")}</span>
        </span>
        {activeCount > 0 ? (
          <span className="rounded-full bg-primary/12 px-2 py-0.5 text-2xs font-medium text-primary tabular-nums">
            {t("settings:env.jobsRunning", { count: activeCount })}
          </span>
        ) : null}
      </div>
      <ul className="m-0 flex list-none flex-col divide-y divide-border/60 p-0">
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} onCancel={(id) => void cancel.run(id)} />
        ))}
      </ul>
    </section>
  );
}
