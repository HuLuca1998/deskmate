import {
  ArrowUpCircle,
  Ban,
  Boxes,
  Check,
  Clock,
  Download,
  LoaderCircle,
  RefreshCw,
  SquareTerminal,
  TriangleAlert,
  X,
} from "lucide-react";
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
import { type JobView, TOOL_GROUP, TOOL_IDS } from "../../../../../server/src/contract/environment.ts";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import { useT } from "../../../i18n/use-t.ts";
import type { SettingItem, SettingsSection } from "../sections.ts";
import { envStore, useEnvStore } from "./env-store.ts";
import { attention, GROUP_ORDER, installRequests, updates } from "./env-view.ts";
import { ToolCard } from "./environment-tool.tsx";

/**
 * 设置里的「环境」（product.md 第 91 条，adr-018）：读没读到主人的终端环境、刷新、
 * 装勾选的几项、全部更新；下面按组列每一项。装和更新都先列出命令，主人确认了才跑。
 */

function when(at: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

function Header() {
  const { t, locale } = useT();
  const { env, check } = useEnvironment();
  const { selected } = useEnvStore();
  const installs = installRequests(env, selected);
  const ups = updates(env);
  const checking = env?.checking || check.pending;
  const shellOk = env?.shell.ok ?? true;
  const refresh = t("settings:env.refresh");
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-3 rounded-xl bg-muted/45 px-3.5 py-2.5">
        {shellOk ? (
          <SquareTerminal className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <TriangleAlert className="size-4 shrink-0 text-warn" aria-hidden />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <b className="text-[12.5px] font-medium">
            {t(shellOk ? "settings:env.shellOk" : "settings:env.shellFallback")}
          </b>
          <small className="truncate text-[11.5px] text-muted-foreground">
            {env ? `${env.shell.path} · ` : ""}
            {env?.checkedAt
              ? t("settings:env.checkedAt", { when: when(env.checkedAt, locale) })
              : t("settings:env.notChecked")}
          </small>
        </div>
        {ups.length > 0 ? (
          <Button
            size="sm"
            variant="secondary"
            title={t("settings:env.updateAll", { count: ups.length })}
            aria-label={t("settings:env.updateAll", { count: ups.length })}
            onClick={() => envStore.ask(ups)}
          >
            <ArrowUpCircle />
            <span className="tabular-nums">{ups.length}</span>
          </Button>
        ) : null}
        {installs.length > 0 ? (
          <Button
            size="sm"
            title={t("settings:env.installPicked", { count: installs.length })}
            aria-label={t("settings:env.installPicked", { count: installs.length })}
            onClick={() => envStore.ask(installs)}
            className="animate-[enter-fade_var(--dur-1)_var(--ease-out-soft)_backwards] motion-reduce:animate-none"
          >
            <Download />
            <span className="tabular-nums">{installs.length}</span>
          </Button>
        ) : null}
        <Button
          size="icon-sm"
          variant="ghost"
          title={refresh}
          aria-label={refresh}
          disabled={checking}
          onClick={() => void check.run()}
        >
          <RefreshCw className={cn(checking && "animate-spin motion-reduce:animate-none")} />
        </Button>
        <ConfirmJobs />
      </div>
      <Jobs />
    </div>
  );
}

/** 「先看命令」：打开时去算这一批要跑什么，主人点开始才真跑 */
function ConfirmJobs() {
  const { t, locale } = useT();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  const { plan, run } = useEnvironment();
  const { confirm } = useEnvStore();
  const [jobs, setJobs] = useState<JobView[] | undefined>();
  // plan.run 每次渲染都是新的：放进 ref，只在换了一批时算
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
          <DialogTitle>{t("settings:env.confirmTitle")}</DialogTitle>
          <DialogDescription>{t("settings:env.confirmNote")}</DialogDescription>
        </DialogHeader>
        <ol className="m-0 flex max-h-72 list-none flex-col gap-2 overflow-y-auto p-0">
          {jobs ? (
            jobs.map((j, i) => (
              <li key={j.id} className="flex flex-col gap-1 rounded-lg bg-muted/50 px-3 py-2">
                <span className="flex items-center gap-2 text-[12.5px]">
                  <span className="text-muted-foreground tabular-nums">{i + 1}.</span>
                  <b className="font-medium">{t(`settings:env.tool.${j.tool}.name`)}</b>
                  <span className="text-muted-foreground">{t(`settings:env.action.${j.action}`)}</span>
                  {j.after.length > 0 ? (
                    <span className="text-[11px] text-muted-foreground">
                      {t("settings:env.after", { names: list.format(j.after.map((id) => names.get(id) ?? id)) })}
                    </span>
                  ) : null}
                </span>
                <code className="font-mono text-[11.5px] break-all text-foreground/85 select-text">{j.command}</code>
              </li>
            ))
          ) : (
            <li className="flex items-center gap-2 px-1 py-3 text-[12.5px] text-muted-foreground">
              <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              {t("settings:env.planning")}
            </li>
          )}
        </ol>
        <DialogFooter>
          <Button variant="outline" onClick={() => envStore.close()} disabled={run.pending}>
            {t("settings:env.cancel")}
          </Button>
          <Button onClick={() => void start()} disabled={!jobs || run.pending}>
            {t("settings:env.start")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATE_ICON: Record<JobView["state"], React.ReactNode> = {
  queued: <Clock className="size-3.5 text-muted-foreground" />,
  running: <LoaderCircle className="size-3.5 animate-spin text-primary motion-reduce:animate-none" />,
  done: <Check className="size-3.5 text-ok" />,
  failed: <X className="size-3.5 text-destructive" />,
  cancelled: <Ban className="size-3.5 text-muted-foreground" />,
};

/** 这一批的进度：每项一行，最后一行输出，排着和在跑的能取消 */
function Jobs() {
  const { t } = useT();
  const { env, cancel } = useEnvironment();
  const jobs = env?.jobs ?? [];
  if (jobs.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
      {jobs.map((j) => {
        const last = j.log.trim().split("\n").at(-1) ?? "";
        const live = j.state === "queued" || j.state === "running";
        const name = t(`settings:env.tool.${j.tool}.name`);
        return (
          <li
            key={j.id}
            className="flex items-start gap-2.5 rounded-lg px-3 py-2 ring-1 ring-border animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] motion-reduce:animate-none"
          >
            <span className="mt-0.5 shrink-0" role="img" aria-label={t(`settings:env.job.${j.state}`)}>
              {STATE_ICON[j.state]}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[12.5px]">
                <b className="font-medium">{name}</b>{" "}
                <span className="text-muted-foreground">
                  {t(`settings:env.action.${j.action}`)} · {t(`settings:env.job.${j.state}`)}
                </span>
              </span>
              <code className="truncate font-mono text-[11px] text-muted-foreground" title={j.command}>
                {j.state === "failed" && j.error
                  ? j.error === "dependency"
                    ? t("settings:env.depFailed")
                    : j.error
                  : last || j.command}
              </code>
            </div>
            {live ? (
              <Button
                size="icon-xs"
                variant="ghost"
                title={t("settings:env.cancelJob", { name })}
                aria-label={t("settings:env.cancelJob", { name })}
                onClick={() => void cancel.run(j.id)}
              >
                <X />
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Badge() {
  const { env } = useEnvironment();
  const n = attention(env);
  return n > 0 ? (
    <span className="rounded-full bg-primary/15 px-1.5 text-[10.5px] text-primary tabular-nums">{n}</span>
  ) : null;
}

const TOOL_ITEMS: SettingItem[] = GROUP_ORDER.flatMap((group) =>
  TOOL_IDS.filter((id) => TOOL_GROUP[id] === group).map((id) => ({
    id: `env-${id}`,
    name: `settings:env.tool.${id}.name`,
    note: `settings:env.tool.${id}.why`,
    group: `settings:env.group.${group}`,
    bare: true,
    divided: true,
    control: () => <ToolCard id={id} />,
  })),
);

export const ENVIRONMENT_SECTION: SettingsSection = {
  id: "environment",
  title: "settings:section.environment",
  icon: <Boxes />,
  badge: <Badge />,
  items: [
    { id: "env-status", name: "settings:env.title", note: "settings:env.note", bare: true, control: () => <Header /> },
    ...TOOL_ITEMS,
  ],
};
