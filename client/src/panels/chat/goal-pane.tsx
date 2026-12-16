import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Circle,
  LoaderCircle,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  ShieldCheck,
  Target,
  Terminal,
  Trash2,
  Undo2,
  X,
  XCircle,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { type GoalStatus, OVERALL_CRITERION } from "../../../../server/src/contract/chat/goal.ts";
import type { GoalAction } from "../../api/dispatch.ts";
import { Collapse } from "../../components/collapse.tsx";
import { ConfirmDialog } from "../../components/shell/project-menu-dialogs.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useGoal } from "../../hooks/use-dispatch.ts";
import { useT } from "../../i18n/use-t.ts";
import { GoalDialog } from "./goal-dialog.tsx";
import { type CriterionRowState, criteriaStates, goalProgress, goalReasonKey } from "./goal-view.ts";

/**
 * 主对话的目标（adr-026 §3.14，product.md 第 128 条）：对话工作台里的「目标」视图（第 145 条 2026-12-16）。
 * 展示目标状态、每条完成标准（命令检查 / 举证 / 验收角色判定）、续跑轮数与预算；
 * 主人可暂停、继续、认可达成、打回（可附一句话）、修改、清掉。「等主人认可」时突出认可与打回。
 */

const STATUS_STYLE: Record<GoalStatus, string> = {
  active: "bg-primary-soft text-primary-text ring-primary-border",
  paused: "bg-secondary text-muted-foreground ring-border",
  blocked: "bg-warn-soft text-warn ring-warn-border",
  exhausted: "bg-warn-soft text-warn ring-warn-border",
  claimed: "bg-info-soft text-info ring-info-border",
  achieved: "bg-ok-soft text-ok ring-ok-border",
};

function CriterionItem({ row }: { row: CriterionRowState }) {
  const { t } = useT();
  const [showTail, setShowTail] = useState(false);

  const Icon =
    row.status === "passed" ? CheckCircle2 : row.status === "failed" || row.status === "rejected" ? XCircle : Circle;
  const iconTone =
    row.status === "passed"
      ? "text-ok"
      : row.status === "failed" || row.status === "rejected"
        ? "text-destructive"
        : "text-muted-foreground";

  return (
    <li
      data-goal-criterion={row.criterion.id}
      className="flex flex-col gap-1.5 rounded-lg bg-card p-2.5 ring-1 ring-inset ring-border"
    >
      <div className="flex items-start gap-2">
        <Icon className={cn("mt-0.5 size-3.5 shrink-0", iconTone)} aria-hidden />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="min-w-0 flex-1 text-xs font-medium text-foreground select-text">
              {row.criterion.text && row.criterion.text !== OVERALL_CRITERION
                ? row.criterion.text
                : t("dispatch:goal.criteria.overall")}
            </span>
            {row.rejections > 0 ? (
              <span className="shrink-0 rounded bg-destructive-soft px-1.5 py-0.5 text-2xs font-medium text-destructive ring-1 ring-inset ring-destructive-border tabular-nums">
                {t("dispatch:goal.criteria.rejectedTimes", { count: row.rejections })}
              </span>
            ) : null}
          </div>

          {row.criterion.command ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex max-w-full items-center gap-1 rounded bg-secondary/70 px-1.5 py-0.5 font-mono text-caption text-foreground/90">
                <Terminal className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                <span className="truncate select-text">{row.criterion.command}</span>
              </span>
              {row.check ? (
                <span
                  className={cn(
                    "rounded px-1.5 py-0.5 text-2xs font-medium ring-1 ring-inset",
                    row.check.ok
                      ? "bg-ok-soft text-ok ring-ok-border"
                      : "bg-destructive-soft text-destructive ring-destructive-border",
                  )}
                >
                  {t(row.check.ok ? "dispatch:goal.criteria.checkPassed" : "dispatch:goal.criteria.checkFailed")}
                </span>
              ) : null}
              {row.check?.tail ? (
                <Tip label={t(showTail ? "dispatch:goal.criteria.hideOutput" : "dispatch:goal.criteria.showOutput")}>
                  <button
                    type="button"
                    aria-expanded={showTail}
                    aria-label={t(showTail ? "dispatch:goal.criteria.hideOutput" : "dispatch:goal.criteria.showOutput")}
                    onClick={() => setShowTail((v) => !v)}
                    className="dm-press inline-flex h-5 items-center gap-0.5 rounded px-1 text-2xs text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronRight
                      className={cn("size-3 transition-transform duration-(--dur-1)", showTail && "rotate-90")}
                      aria-hidden
                    />
                  </button>
                </Tip>
              ) : null}
            </div>
          ) : null}

          {row.check?.tail ? (
            <Collapse open={showTail}>
              <pre className="m-0 mt-1 max-h-36 overflow-auto rounded-md bg-secondary/50 p-2 font-mono text-2xs leading-relaxed break-all whitespace-pre-wrap text-muted-foreground select-text">
                {row.check.tail}
              </pre>
            </Collapse>
          ) : null}

          {row.evidence ? (
            <p className="m-0 rounded-md bg-secondary/45 px-2 py-1 text-caption leading-relaxed text-foreground/90 select-text">
              <span className="mr-1.5 font-medium text-muted-foreground">{t("dispatch:goal.criteria.evidence")}</span>
              {row.evidence}
            </p>
          ) : null}

          {row.verdict ? (
            <div
              className={cn(
                "flex items-start gap-1.5 rounded-md px-2 py-1 text-caption ring-1 ring-inset",
                row.verdict.pass === false
                  ? "bg-destructive-soft/75 text-destructive ring-destructive-border"
                  : row.verdict.pass === true
                    ? "bg-ok-soft/70 text-ok ring-ok-border"
                    : "bg-secondary/60 text-muted-foreground ring-border",
              )}
            >
              <ShieldCheck className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1">
                <span className="mr-1.5 font-medium">
                  {t(
                    row.verdict.pass === false
                      ? "dispatch:goal.criteria.reviewFail"
                      : row.verdict.pass === true
                        ? "dispatch:goal.criteria.reviewPass"
                        : "dispatch:goal.criteria.reviewUnknown",
                  )}
                </span>
                <span className="select-text">{row.verdict.reason}</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </li>
  );
}

/** 目标的一个操作钮：图标 + 悬停提示（06-ui §5） */
function GoalIconButton(p: {
  label: string;
  action?: string;
  tone?: string;
  disabled: boolean;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <Tip label={p.label}>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        data-goal-action={p.action}
        aria-label={p.label}
        disabled={p.disabled}
        onClick={p.onClick}
        className={cn(
          "dm-touch-target rounded-sm",
          p.tone ?? "text-muted-foreground hover:bg-secondary hover:text-foreground",
        )}
      >
        {p.children}
      </Button>
    </Tip>
  );
}

/** 还没设目标：一句说明 + 设定按钮 */
function GoalEmpty({ onSet }: { onSet(): void }) {
  const { t } = useT();
  const label = t("dispatch:goal.set");
  return (
    <div
      data-goal-pane=""
      data-goal-status="none"
      className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"
    >
      <span className="grid size-9 place-items-center rounded-xl bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border">
        <Target className="size-4" aria-hidden />
      </span>
      <p className="m-0 max-w-64 text-caption leading-relaxed text-muted-foreground">{t("dispatch:goal.empty")}</p>
      <Tip label={label}>
        <Button
          size="icon-sm"
          data-goal-set=""
          aria-label={label}
          onClick={onSet}
          className="dm-touch-target rounded-md"
        >
          <Plus />
        </Button>
      </Tip>
    </div>
  );
}

/**
 * 目标视图：对话工作台里和文件树、任务总览并列的一格（product.md 第 145 条 2026-12-16），
 * 原来贴在对话正文顶上那条可展开的目标条搬进来，在这里一直摊开。设定 / 修改的弹窗也归它管。
 */
export function GoalPane({ sessionId }: { sessionId: string }) {
  const { t } = useT();
  const { goal, loading, save, act } = useGoal(sessionId);
  const [dialog, setDialog] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectNote, setRejectNote] = useState("");
  const [clearing, setClearing] = useState(false);
  const pending = act.pending;
  const onAct = async (action: GoalAction, note?: string) => (await act.run({ action, note })) !== undefined;

  const dialogEl = (
    <GoalDialog
      open={dialog}
      initial={goal}
      pending={save.pending}
      onClose={() => setDialog(false)}
      onSave={async (draft) => (await save.run(draft)) !== undefined}
    />
  );

  if (!goal) {
    return loading ? (
      <div className="grid h-full place-items-center">
        <LoaderCircle className="size-4 animate-spin text-muted-foreground" aria-hidden />
      </div>
    ) : (
      <>
        <GoalEmpty onSet={() => setDialog(true)} />
        {dialogEl}
      </>
    );
  }

  const rows = criteriaStates(goal);
  const prog = goalProgress(goal);
  const reasonKey = goalReasonKey(goal.reason);
  const canPause = goal.status === "active";
  const canResume = goal.status === "paused" || goal.status === "blocked" || goal.status === "exhausted";
  const isClaimed = goal.status === "claimed";
  const canAccept = goal.status !== "achieved";

  const sendReject = async () => {
    if (pending) return;
    const ok = await onAct("reject", rejectNote.trim() || undefined);
    if (ok) {
      setRejecting(false);
      setRejectNote("");
    }
  };

  return (
    <section
      data-goal-pane=""
      data-goal-status={goal.status}
      aria-label={t("dispatch:goal.title")}
      className="flex h-full min-h-0 flex-col"
    >
      <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-1.5">
        <span
          data-goal-status-badge=""
          className={cn(
            "shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold ring-1 ring-inset",
            STATUS_STYLE[goal.status],
          )}
        >
          {t(`dispatch:goal.status.${goal.status}`)}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-caption text-muted-foreground tabular-nums">
          {t("dispatch:goal.criteriaProgress", { met: prog.met, total: prog.total })}
        </span>
        <div className="flex shrink-0 items-center gap-0.5">
          {canPause ? (
            <GoalIconButton
              label={t("dispatch:goal.actions.pause")}
              action="pause"
              disabled={pending}
              onClick={() => void onAct("pause")}
            >
              <Pause />
            </GoalIconButton>
          ) : null}
          {canResume ? (
            <GoalIconButton
              label={t("dispatch:goal.actions.resume")}
              action="resume"
              tone="text-primary-text hover:bg-primary-soft"
              disabled={pending}
              onClick={() => void onAct("resume")}
            >
              <Play />
            </GoalIconButton>
          ) : null}
          {canAccept && !isClaimed ? (
            <GoalIconButton
              label={t("dispatch:goal.actions.accept")}
              action="accept"
              tone="text-ok hover:bg-ok-soft"
              disabled={pending}
              onClick={() => void onAct("accept")}
            >
              <CheckCheck />
            </GoalIconButton>
          ) : null}
          <GoalIconButton label={t("dispatch:goal.edit")} disabled={pending} onClick={() => setDialog(true)}>
            <Pencil />
          </GoalIconButton>
          <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
          <GoalIconButton
            label={t("dispatch:goal.actions.clear")}
            action="clear"
            tone="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            disabled={pending}
            onClick={() => setClearing(true)}
          >
            <Trash2 />
          </GoalIconButton>
        </div>
      </div>

      <div data-goal-detail="" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
        <div className="flex flex-col gap-2.5">
          {isClaimed ? (
            <div
              data-goal-claimed=""
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl bg-primary-soft/65 p-3 ring-1 ring-inset ring-primary-border"
            >
              <p className="m-0 min-w-0 flex-1 text-xs font-medium text-foreground">
                {t("dispatch:goal.claimedPrompt")}
              </p>
              <div className="flex shrink-0 items-center gap-1.5">
                {/* 认不认这个目标达成了，是主人拍板的事：按钮写字（06-ui §5.3） */}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  data-goal-action="reject"
                  disabled={pending}
                  onClick={() => setRejecting((v) => !v)}
                  className="dm-touch-target rounded-md"
                >
                  <Undo2 />
                  {t("dispatch:goal.actions.reject")}
                </Button>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  data-goal-action="accept"
                  disabled={pending}
                  onClick={() => void onAct("accept")}
                  className="dm-touch-target rounded-md"
                >
                  <CheckCheck />
                  {t("dispatch:goal.actions.accept")}
                </Button>
              </div>
            </div>
          ) : null}

          {goal.status === "blocked" && goal.reason ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-warn-soft/75 px-3 py-2 text-xs text-warn ring-1 ring-inset ring-warn-border"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{reasonKey ? t(reasonKey) : goal.reason}</span>
            </div>
          ) : null}

          <div className="flex flex-col gap-1">
            <p className="m-0 text-body leading-relaxed text-foreground select-text">{goal.objective}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 font-mono text-caption text-muted-foreground tabular-nums">
                <span>
                  {goal.maxTurns !== undefined
                    ? t("dispatch:goal.turnsMax", { turns: goal.turns, max: goal.maxTurns })
                    : t("dispatch:goal.turns", { turns: goal.turns })}
                </span>
                {goal.maxMinutes !== undefined ? (
                  <>
                    <span>·</span>
                    <span>{t("dispatch:goal.minutesMax", { max: goal.maxMinutes })}</span>
                  </>
                ) : null}
              </div>
              {!isClaimed && !rejecting ? (
                <Tip label={t("dispatch:goal.actions.reject")}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon-xs"
                    data-goal-action="reject"
                    aria-label={t("dispatch:goal.actions.reject")}
                    disabled={pending}
                    onClick={() => setRejecting(true)}
                    className="dm-touch-target shrink-0 rounded-sm"
                  >
                    <Undo2 />
                  </Button>
                </Tip>
              ) : null}
            </div>
          </div>

          {rejecting ? (
            <div className="flex items-center gap-1.5 rounded-lg bg-secondary/45 p-2 ring-1 ring-inset ring-border">
              <Input
                autoFocus
                value={rejectNote}
                maxLength={4000}
                data-goal-reject-note=""
                placeholder={t("dispatch:goal.actions.rejectNotePlaceholder")}
                onChange={(e) => setRejectNote(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void sendReject();
                  }
                  if (e.key === "Escape") setRejecting(false);
                }}
                className="h-7 flex-1 text-base select-text sm:text-xs"
              />
              <Tip label={t("dispatch:goal.actions.rejectSend")}>
                <Button
                  type="button"
                  size="icon-xs"
                  data-goal-reject-send=""
                  aria-label={t("dispatch:goal.actions.rejectSend")}
                  disabled={pending}
                  onClick={() => void sendReject()}
                  className="dm-touch-target rounded-sm"
                >
                  <Send />
                </Button>
              </Tip>
              <GoalIconButton label={t("dispatch:goal.cancel")} disabled={pending} onClick={() => setRejecting(false)}>
                <X />
              </GoalIconButton>
            </div>
          ) : null}

          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {rows.map((row) => (
              <CriterionItem key={row.criterion.id} row={row} />
            ))}
          </ul>
        </div>
      </div>

      <ConfirmDialog
        open={clearing}
        pending={pending}
        title={t("dispatch:goal.clearTitle")}
        note={t("dispatch:goal.clearNote")}
        confirm={t("dispatch:goal.clearConfirm")}
        onClose={() => setClearing(false)}
        onConfirm={async () => {
          const ok = await onAct("clear");
          if (ok) setClearing(false);
        }}
      />
      {dialogEl}
    </section>
  );
}
