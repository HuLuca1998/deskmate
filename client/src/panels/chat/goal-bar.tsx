import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Circle,
  Pause,
  Pencil,
  Play,
  Send,
  ShieldCheck,
  Target,
  Terminal,
  Trash2,
  Undo2,
  X,
  XCircle,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { type Goal, type GoalStatus, OVERALL_CRITERION } from "../../../../server/src/contract/chat/goal.ts";
import type { GoalAction } from "../../api/dispatch.ts";
import { Collapse } from "../../components/collapse.tsx";
import { ConfirmDialog } from "../../components/shell/project-menu-dialogs.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { type CriterionRowState, criteriaStates, goalProgress, goalReasonKey } from "./goal-view.ts";

/**
 * 主对话目标状态条与详情卡（adr-026 §3.14，product.md 第 128 条）：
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

export function GoalBar({
  goal,
  expanded,
  onExpandedChange,
  pending,
  onEdit,
  onAct,
}: {
  goal: Goal;
  expanded: boolean;
  onExpandedChange(open: boolean): void;
  pending: boolean;
  onEdit(): void;
  onAct(action: GoalAction, note?: string): Promise<boolean>;
}) {
  const { t } = useT();
  const compact = useCompact();
  const [rejecting, setRejecting] = useState(false);
  const [rejectNote, setRejectNote] = useState("");
  const [clearing, setClearing] = useState(false);

  // 等主人认可或空转停下时自动展开，第一时间让主人看见并拍板
  useEffect(() => {
    if (goal.status === "claimed" || goal.status === "blocked") onExpandedChange(true);
  }, [goal.status, onExpandedChange]);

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
      data-goal-bar=""
      data-goal-status={goal.status}
      aria-label={t("dispatch:goal.title")}
      className={cn("shrink-0 border-b border-border", isClaimed ? "bg-info-soft/35" : "bg-surface-tool/85")}
    >
      {/* 手机上收起时只留一行：状态、目标一句话；暂停、修改这些操作展开后才露（找茬 C11） */}
      <div className={cn("flex items-center gap-1.5 px-3 py-1.5", compact ? "flex-nowrap" : "flex-wrap")}>
        <button
          type="button"
          data-goal-toggle=""
          aria-expanded={expanded}
          aria-label={t(expanded ? "dispatch:goal.collapse" : "dispatch:goal.expand")}
          onClick={() => onExpandedChange(!expanded)}
          className="dm-press-row flex min-w-0 flex-1 items-center gap-2 rounded-md py-0.5 pr-1 text-left text-xs outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)",
              expanded && "rotate-90",
            )}
            aria-hidden
          />
          <Target className="size-3.5 shrink-0 text-primary-text" aria-hidden />
          <span
            data-goal-status-badge=""
            className={cn(
              "shrink-0 rounded px-1.5 py-0.5 text-2xs font-semibold ring-1 ring-inset",
              STATUS_STYLE[goal.status],
            )}
          >
            {t(`dispatch:goal.status.${goal.status}`)}
          </span>
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{goal.objective}</span>
          <span className="hidden shrink-0 font-mono text-caption text-muted-foreground tabular-nums sm:inline">
            {t("dispatch:goal.criteriaProgress", { met: prog.met, total: prog.total })}
          </span>
          <span className="hidden shrink-0 font-mono text-caption text-muted-foreground tabular-nums md:inline">
            {goal.maxTurns !== undefined
              ? t("dispatch:goal.turnsMax", { turns: goal.turns, max: goal.maxTurns })
              : t("dispatch:goal.turns", { turns: goal.turns })}
          </span>
        </button>

        <div className={cn("flex shrink-0 items-center gap-0.5", compact && !expanded && "hidden")}>
          {canPause ? (
            <Tip label={t("dispatch:goal.actions.pause")}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-goal-action="pause"
                aria-label={t("dispatch:goal.actions.pause")}
                disabled={pending}
                onClick={() => void onAct("pause")}
                className="dm-touch-target rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <Pause />
              </Button>
            </Tip>
          ) : null}
          {canResume ? (
            <Tip label={t("dispatch:goal.actions.resume")}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-goal-action="resume"
                aria-label={t("dispatch:goal.actions.resume")}
                disabled={pending}
                onClick={() => void onAct("resume")}
                className="dm-touch-target rounded-sm text-primary-text hover:bg-primary-soft"
              >
                <Play />
              </Button>
            </Tip>
          ) : null}
          {canAccept && !isClaimed ? (
            <Tip label={t("dispatch:goal.actions.accept")}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                data-goal-action="accept"
                aria-label={t("dispatch:goal.actions.accept")}
                disabled={pending}
                onClick={() => void onAct("accept")}
                className="dm-touch-target rounded-sm text-ok hover:bg-ok-soft"
              >
                <CheckCheck />
              </Button>
            </Tip>
          ) : null}
          <Tip label={t("dispatch:goal.edit")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-goal-edit=""
              aria-label={t("dispatch:goal.edit")}
              disabled={pending}
              onClick={onEdit}
              className="dm-touch-target rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
            >
              <Pencil />
            </Button>
          </Tip>
          <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
          <Tip label={t("dispatch:goal.actions.clear")}>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-goal-action="clear"
              aria-label={t("dispatch:goal.actions.clear")}
              disabled={pending}
              onClick={() => setClearing(true)}
              className="dm-touch-target rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            >
              <Trash2 />
            </Button>
          </Tip>
        </div>
      </div>

      <Collapse open={expanded}>
        <div
          data-goal-detail=""
          className="max-h-[42dvh] overflow-y-auto overscroll-contain border-t border-border/80 bg-background/75 px-3 py-3"
        >
          <div className="mx-auto flex w-full max-w-[760px] flex-col gap-2.5">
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
                  <span>·</span>
                  <span>{t("dispatch:goal.criteriaProgress", { met: prog.met, total: prog.total })}</span>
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
                <Tip label={t("dispatch:goal.cancel")}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("dispatch:goal.cancel")}
                    disabled={pending}
                    onClick={() => setRejecting(false)}
                    className="dm-touch-target rounded-sm text-muted-foreground"
                  >
                    <X />
                  </Button>
                </Tip>
              </div>
            ) : null}

            <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
              {rows.map((row) => (
                <CriterionItem key={row.criterion.id} row={row} />
              ))}
            </ul>
          </div>
        </div>
      </Collapse>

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
    </section>
  );
}
