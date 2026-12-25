import { ArrowUpRight, ChevronRight, CircleStop, LoaderCircle, OctagonX, PackageCheck, Send } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { AskView, JobView } from "../../../../server/src/contract/jobs.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { LoadFailed } from "../../components/load-failed.tsx";
import { ConfirmDialog } from "../../components/shell/project-menu-dialogs.tsx";
import { useOpenPanel } from "../../components/shell/shell-context.ts";
import { Tip, TipButton } from "../../components/tooltip.tsx";
import { useJob, type useJobs } from "../../hooks/use-jobs.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId } from "../chat/chat-panels.ts";
import {
  isLive,
  itemStatusKey,
  pendingAsks,
  readJobDetail,
  shortDuration,
  stateKey,
  type Tone,
  toneOf,
  verdictKey,
  waitingWords,
} from "./jobs-view.ts";

/**
 * 「外部派遣」里的活单（adr-036）：一行一路——状态点、名字、谁在干、干了多久、多久没动静；
 * 没答的请求就地给主人答（管理者一直不答升上来的，或者主人想替它答）；停、打开对话；展开看交活的三栏。
 */

type Jobs = ReturnType<typeof useJobs>;

const DOT: Record<Tone, string> = {
  work: "bg-primary",
  wait: "bg-warn",
  ok: "bg-ok",
  warn: "bg-warn",
  bad: "bg-destructive",
  idle: "bg-muted-foreground",
};

function AskBox({ job, ask, jobs }: { job: JobView; ask: AskView; jobs: Jobs }) {
  const { t } = useT();
  const [text, setText] = useState("");
  const send = (decision: string) => void jobs.answer.run({ job: job.id, ask: ask.id, decision });
  const options = ask.kind === "permission" ? ["allow", "deny"] : ask.options;
  return (
    <div
      data-ask={ask.id}
      className="flex flex-col gap-2 rounded-lg bg-warn-soft/60 p-2.5 ring-1 ring-inset ring-warn-border"
    >
      <div className="flex items-start gap-2">
        <span className="shrink-0 rounded-md bg-card px-1.5 py-0.5 font-mono text-2xs text-muted-foreground ring-1 ring-inset ring-border">
          {ask.id}
        </span>
        <p className="m-0 min-w-0 flex-1 text-xs leading-relaxed text-foreground select-text">{ask.question}</p>
      </div>
      {ask.recommend ? (
        <p className="m-0 text-caption text-muted-foreground select-text">
          {t("dispatch:jobs.recommends", { text: ask.recommend })}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-1.5">
        {options.map((o, i) => (
          <button
            key={o}
            type="button"
            data-ask-option={i + 1}
            disabled={jobs.answer.pending}
            onClick={() => send(ask.kind === "permission" ? o : `${i + 1}`)}
            className="dm-press max-w-full truncate rounded-md bg-card px-2 py-1 text-left text-caption text-foreground ring-1 ring-inset ring-border hover:bg-secondary disabled:opacity-50"
          >
            {ask.kind === "permission" ? t(`dispatch:jobs.perm.${o}`) : `${i + 1}. ${o.replace(/^\s*\d+[.)]\s*/, "")}`}
          </button>
        ))}
      </div>
      {ask.kind === "question" ? (
        <div className="flex items-center gap-1.5">
          <Input
            value={text}
            data-ask-text=""
            placeholder={t("dispatch:jobs.answerPlaceholder")}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              // 输入法选字的那一下回车不算：不然半截话就发给管理者了
              if (e.key === "Enter" && !e.nativeEvent.isComposing && text.trim()) send(text.trim());
            }}
            className="h-7 text-xs"
          />
          <TipButton
            label={t("dispatch:jobs.answer")}
            type="button"
            size="icon-sm"
            disabled={!text.trim() || jobs.answer.pending}
            onClick={() => send(text.trim())}
            className="shrink-0 rounded-md"
          >
            {jobs.answer.pending ? <LoaderCircle className="animate-spin" /> : <Send />}
          </TipButton>
        </div>
      ) : null}
      <span className="text-2xs text-muted-foreground">
        {ask.noDefault ? t("dispatch:jobs.noDefault") : t("dispatch:jobs.fallback", { text: ask.fallback ?? "" })}
      </span>
    </div>
  );
}

/** 展开后：报告的要点、验收的判定、现场 */
function JobDetail({ id }: { id: string }) {
  const { t } = useT();
  const q = useJob(id);
  if (q.isPending)
    return <LoaderCircle className="mx-auto my-3 size-4 animate-spin text-muted-foreground" aria-hidden />;
  if (q.isError) return <LoadFailed inline onRetry={() => void q.refetch()} busy={q.isFetching} />;
  const d = readJobDetail(q.data);
  const statusWord = (status: string) => {
    const key = itemStatusKey(status);
    return key ? t(key) : status;
  };
  const verdictWord = (verdict: string) => {
    const key = verdictKey(verdict);
    return key ? t(key) : verdict;
  };
  return (
    <div data-job-detail={id} className="flex flex-col gap-2.5 border-t border-border/70 pt-2.5 text-caption">
      {d.report ? (
        <div className="flex flex-col gap-1">
          <span className="font-medium text-foreground">{t("dispatch:jobs.reported")}</span>
          <p className="m-0 leading-relaxed text-foreground/90 select-text">{d.report.summary}</p>
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
            {d.report.items.map((i) => (
              <li key={i.criterion} className="flex gap-1.5">
                <span className={cn("shrink-0", i.status === "done" ? "text-ok" : "text-warn")}>
                  {statusWord(i.status)}
                </span>
                <span className="min-w-0 truncate text-muted-foreground">{i.criterion}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {d.commits.length > 0 || d.uncommitted > 0 ? (
        <div className="flex flex-col gap-1">
          <span className="font-medium text-foreground">{t("dispatch:jobs.observed")}</span>
          {d.commits.map((c) => (
            <span key={c.sha} className="truncate font-mono text-muted-foreground">
              {c.sha} {c.subject}
            </span>
          ))}
          {d.uncommitted > 0 ? (
            <span className="text-warn">{t("dispatch:jobs.uncommitted", { count: d.uncommitted })}</span>
          ) : null}
        </div>
      ) : null}
      {d.checks.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          {d.checks.map((c) => (
            <span
              key={c.name}
              className={cn(
                "rounded-md px-1.5 py-0.5 font-mono ring-1 ring-inset",
                c.verdict === "pass" || c.verdict === "pre_existing"
                  ? "bg-ok-soft text-ok ring-ok-border"
                  : "bg-destructive-soft text-destructive ring-destructive-border",
              )}
            >
              {c.name} · {verdictWord(c.verdict)}
            </span>
          ))}
        </div>
      ) : null}
      {d.scene ? (
        <div className="flex flex-col gap-1">
          <span className="font-medium text-foreground">{t("dispatch:jobs.scene")}</span>
          {d.scene.reason ? <span className="text-muted-foreground select-text">{d.scene.reason}</span> : null}
          {d.scene.wasDoing.map((cmd) => (
            <span key={cmd} className="truncate font-mono text-muted-foreground">
              ▸ {cmd}
            </span>
          ))}
          {d.scene.processes.map((p) => (
            <span key={p.cmd} className="truncate font-mono text-muted-foreground">
              {p.action}: {p.cmd}
            </span>
          ))}
        </div>
      ) : null}
      {!d.report && d.commits.length === 0 && d.uncommitted === 0 && d.checks.length === 0 && !d.scene ? (
        <span className="text-muted-foreground">{t("dispatch:jobs.nothingYet")}</span>
      ) : null}
    </div>
  );
}

function JobRow({ job, jobs, now }: { job: JobView; jobs: Jobs; now: number }) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const [open, setOpen] = useState(false);
  const [closing, setClosing] = useState(false);
  const [killing, setKilling] = useState(false);
  const live = isLive(job);
  const asks = pendingAsks(job);
  const idle = live && job.lastActivityAt ? now - job.lastActivityAt : undefined;
  return (
    <article
      data-job={job.label}
      className="flex flex-col gap-2.5 rounded-xl bg-card p-3 shadow-tile ring-1 ring-inset ring-border"
    >
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          aria-expanded={open}
          aria-label={t("dispatch:jobs.details")}
          onClick={() => setOpen((v) => !v)}
          className="dm-press grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-secondary"
        >
          <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} aria-hidden />
        </button>
        <span className={cn("size-2 shrink-0 rounded-full", DOT[toneOf(job)], live && "animate-pulse")} aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono text-xs font-medium text-foreground">{job.label}</span>
            <span className="shrink-0 text-caption text-muted-foreground">{t(stateKey(job))}</span>
          </div>
          <Tip label={job.title}>
            <span className="truncate text-caption text-muted-foreground">{job.title}</span>
          </Tip>
        </div>
        <span className="hidden shrink-0 items-center gap-1 text-caption text-muted-foreground sm:inline-flex">
          <AgentIconById id={job.agent === "agy" ? "agy" : "codex"} className="size-3.5" />
          {job.role}
        </span>
        <span className="shrink-0 text-right text-caption tabular-nums text-muted-foreground">
          {shortDuration(job.workedMs, t)}
          {idle !== undefined && idle > 60_000 ? (
            <span className="block text-2xs text-warn">
              {t("dispatch:jobs.quietFor", { ago: shortDuration(idle, t) })}
            </span>
          ) : null}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          <TipButton
            label={t("dispatch:jobs.openChat")}
            type="button"
            variant="ghost"
            size="icon-sm"
            data-job-open={job.label}
            onClick={() => openPanel(chatPanelId(job.session))}
            className="rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <ArrowUpRight />
          </TipButton>
          {live ? (
            <>
              <TipButton
                label={t("dispatch:jobs.stopGraceful")}
                type="button"
                variant="ghost"
                size="icon-sm"
                data-job-stop={job.label}
                disabled={jobs.stop.pending || job.life === "wrapping"}
                onClick={() => void jobs.stop.run({ job: job.id, mode: "graceful" })}
                className="rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <CircleStop />
              </TipButton>
              {/* 危险的那一个隔开摆、点了先问（06-ui §5.4，product.md 第 124 条）：以前两个键同形相邻，误点就杀掉一路正在干的活 */}
              <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
              <TipButton
                label={t("dispatch:jobs.stopNow")}
                type="button"
                variant="ghost"
                size="icon-sm"
                data-job-kill={job.label}
                disabled={jobs.stop.pending}
                onClick={() => setKilling(true)}
                className="rounded-md text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
              >
                <OctagonX />
              </TipButton>
            </>
          ) : job.life !== "closed" ? (
            <TipButton
              label={t("dispatch:jobs.close")}
              type="button"
              variant="ghost"
              size="icon-sm"
              data-job-close={job.label}
              disabled={jobs.close.pending}
              onClick={() => setClosing(true)}
              className="rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <PackageCheck />
            </TipButton>
          ) : null}
        </div>
      </div>
      <ConfirmDialog
        open={killing}
        pending={jobs.stop.pending}
        title={t("dispatch:jobs.killTitle", { name: job.label })}
        note={t("dispatch:jobs.killNote")}
        confirm={t("dispatch:jobs.killConfirm")}
        onClose={() => setKilling(false)}
        onConfirm={async () => {
          await jobs.stop.run({ job: job.id, mode: "now" });
          setKilling(false);
        }}
      />
      <ConfirmDialog
        open={closing}
        pending={jobs.close.pending}
        title={t("dispatch:jobs.closeTitle", { name: job.label })}
        note={t("dispatch:jobs.closeNote")}
        confirm={t("dispatch:jobs.closeConfirm")}
        onClose={() => setClosing(false)}
        onConfirm={async () => {
          if ((await jobs.close.run(job.id)) !== undefined) setClosing(false);
        }}
      />
      {job.queuedFor?.length ? (
        <span className="pl-[52px] text-caption text-muted-foreground">
          {t("dispatch:jobs.waitingFor", {
            what: job.queuedFor.map((w) => waitingWords(w, t)).join(t("dispatch:jobs.wait.sep")),
          })}
        </span>
      ) : null}
      {asks.length ? (
        <div className="flex flex-col gap-2 sm:pl-[52px]">
          {asks.map((a) => (
            <AskBox key={a.id} job={job} ask={a} jobs={jobs} />
          ))}
        </div>
      ) : null}
      {open ? (
        <div className="sm:pl-[52px]">
          <JobDetail id={job.id} />
        </div>
      ) : null}
    </article>
  );
}

export function JobList({ jobs, list, now }: { jobs: Jobs; list: readonly JobView[]; now: number }) {
  return (
    <div data-jobs="" className="flex flex-col gap-2">
      {list.map((j) => (
        <JobRow key={j.id} job={j} jobs={jobs} now={now} />
      ))}
    </div>
  );
}
