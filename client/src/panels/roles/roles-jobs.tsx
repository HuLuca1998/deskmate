import { LoaderCircle, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { LoadFailed } from "../../components/load-failed.tsx";
import { TipButton } from "../../components/tooltip.tsx";
import { useJobs } from "../../hooks/use-jobs.ts";
import { useT } from "../../i18n/use-t.ts";
import { ConnectDialog, ManagerList } from "./jobs-connect.tsx";
import { JobList } from "./jobs-list.tsx";
import { JobSettingsForm } from "./jobs-settings.tsx";
import { sortJobs } from "./jobs-view.ts";

/**
 * 「子代理」面板的「外部派遣」页（adr-036）：本机别的 AI（Claude Code）当管理者，经 Deskmate 直属指派子 agent。
 * 上面是连接（发、复制命令、权限上限、撤），中间是活单（看、替管理者答、停、开对话），下面是名额与资源。
 */

/** 每 15 秒刷一次「多久了」，推送之外不重取数据 */
function useNow(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function RolesJobsView() {
  const { t } = useT();
  const jobs = useJobs();
  const now = useNow();
  const [connecting, setConnecting] = useState(false);
  const [closed, setClosed] = useState(false);
  const state = jobs.state;
  if (jobs.failed && !state) return <LoadFailed onRetry={jobs.retry} busy={jobs.retrying} />;
  if (jobs.loading && !state)
    return (
      <div className="grid place-items-center py-16 text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" aria-hidden />
      </div>
    );
  const all = sortJobs(state?.jobs ?? []);
  const list = all.filter((j) => closed || j.life !== "closed");
  const closedCount = all.length - all.filter((j) => j.life !== "closed").length;
  const managers = state?.managers ?? [];
  return (
    <div data-roles-jobs="" className="@container flex flex-col gap-5">
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-col">
            <h2 className="m-0 text-sm font-semibold text-foreground">{t("dispatch:jobs.connections")}</h2>
            <span className="text-caption text-muted-foreground">{t("dispatch:jobs.connectionsNote")}</span>
          </div>
          <TipButton
            label={t("dispatch:jobs.connectNew")}
            type="button"
            size="icon-sm"
            data-connect-new=""
            onClick={() => setConnecting(true)}
            className="shrink-0 rounded-md"
          >
            <Plus />
          </TipButton>
        </div>
        {managers.length === 0 ? (
          <p className="m-0 rounded-xl bg-secondary/25 px-4 py-8 text-center text-xs leading-relaxed text-muted-foreground ring-1 ring-inset ring-border">
            {t("dispatch:jobs.emptyConnections")}
          </p>
        ) : (
          <ManagerList jobs={jobs} now={now} />
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="m-0 text-sm font-semibold text-foreground">{t("dispatch:jobs.jobs")}</h2>
          {closedCount > 0 ? (
            <button
              type="button"
              data-jobs-closed=""
              onClick={() => setClosed((v) => !v)}
              className={cn(
                "dm-press rounded-md px-2 py-0.5 text-caption ring-1 ring-inset ring-border",
                closed ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t(closed ? "dispatch:jobs.hideClosed" : "dispatch:jobs.showClosed", { count: closedCount })}
            </button>
          ) : null}
        </div>
        {list.length === 0 ? (
          <p className="m-0 rounded-xl bg-secondary/25 px-4 py-8 text-center text-xs text-muted-foreground ring-1 ring-inset ring-border">
            {t(managers.length ? "dispatch:jobs.emptyJobs" : "dispatch:jobs.emptyJobsNoConnection")}
          </p>
        ) : (
          <JobList jobs={jobs} list={list} now={now} />
        )}
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex min-w-0 flex-col">
          <h2 className="m-0 text-sm font-semibold text-foreground">{t("dispatch:jobs.quota.title")}</h2>
          <span className="text-caption text-muted-foreground">{t("dispatch:jobs.quota.note")}</span>
        </div>
        <JobSettingsForm jobs={jobs} />
      </section>

      <ConnectDialog open={connecting} onClose={() => setConnecting(false)} jobs={jobs} />
    </div>
  );
}
