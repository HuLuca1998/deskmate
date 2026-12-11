import { ArrowUpRight, Check, LoaderCircle, Star, X } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { AgentSettings } from "../../../../server/src/contract/chat/agents.ts";
import { DIMENSIONS, type Role, type RoleCall } from "../../../../server/src/contract/chat/roles.ts";
import type { JobState } from "../../../../server/src/contract/chat/views.ts";
import { AgentIconById } from "../../components/agent-icon.tsx";
import { useOpenPanel } from "../../components/shell/shell-context.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useAllSessions } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId, configWords, tokens } from "../chat/chat-panels.ts";
import { callMinutes, formatChosenEntries, parseScoreInput, recentCallsDescending, scoreTone } from "./roles-view.ts";

/**
 * 最近调用列表（adr-026 §3.9）：展示每一次子代理调用的角色、agent 与配置、结果、上级评分与四维、理由；
 * 主人可就地给任意一次调用另打 0–100 分（不盖掉上级打的分）。
 */

const JOB_TONE: Record<JobState, string> = {
  working: "bg-primary-soft text-primary-text ring-primary-border",
  done: "bg-ok-soft text-ok ring-ok-border",
  failed: "bg-destructive-soft text-destructive ring-destructive-border",
  exhausted: "bg-warn-soft text-warn ring-warn-border",
  stopped: "bg-secondary text-muted-foreground ring-border",
};

const SCORE_TONE = {
  ok: "bg-ok-soft text-ok ring-ok-border",
  warn: "bg-warn-soft text-warn ring-warn-border",
  destructive: "bg-destructive-soft text-destructive ring-destructive-border",
  muted: "bg-secondary text-muted-foreground ring-border",
} as const;

function CallCard({
  call,
  roleName,
  agentInfo,
  canOpen,
  ratingPending,
  onOpenChat,
  onRate,
}: {
  call: RoleCall;
  roleName: string | undefined;
  agentInfo: AgentSettings | undefined;
  canOpen: boolean;
  ratingPending: boolean;
  onOpenChat(): void;
  onRate(score: number): Promise<boolean>;
}) {
  const { t } = useT();
  const words = configWords(t);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const chips = formatChosenEntries(call.chosen, agentInfo?.catalog, words);
  const mins = callMinutes(call);
  const parsed = parseScoreInput(draft);

  const openEditor = () => {
    setDraft(call.ownerScore !== undefined ? String(call.ownerScore) : "");
    setEditing(true);
  };

  const submit = async () => {
    if (parsed === undefined || ratingPending) return;
    const ok = await onRate(parsed);
    if (ok) setEditing(false);
  };

  const rateLabel = t(
    call.ownerScore !== undefined ? "dispatch:roles.calls.editOwnerScore" : "dispatch:roles.calls.rateOwner",
  );

  return (
    <article
      data-role-call={call.id}
      className="flex flex-col gap-2.5 rounded-xl bg-card p-3.5 shadow-tile ring-1 ring-inset ring-border"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="text-body font-semibold text-foreground">{roleName ?? call.role}</span>
          <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
            {call.role}
          </span>
          <span className="inline-flex items-center gap-1 rounded-md bg-secondary/70 px-1.5 py-0.5 text-caption text-foreground">
            <AgentIconById id={call.agent} className="size-3 shrink-0" />
            <span>{agentInfo?.name ?? call.agent}</span>
          </span>
          {chips.map((c) => (
            <span
              key={c.key}
              className="rounded-md bg-secondary/50 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground ring-1 ring-inset ring-border"
            >
              {c.valueLabel}
            </span>
          ))}
          {call.taskType ? (
            <span className="rounded-md bg-info-soft px-1.5 py-0.5 text-caption text-info ring-1 ring-inset ring-info-border">
              {call.taskType}
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {call.result ? (
            <span
              className={cn(
                "inline-flex h-5 items-center rounded-md px-1.5 text-caption font-medium ring-1 ring-inset",
                JOB_TONE[call.result],
              )}
            >
              {t(`dispatch:roles.job.${call.result}`)}
            </span>
          ) : null}
          {canOpen ? (
            <Tip label={t("dispatch:roles.calls.openChat")}>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={t("dispatch:roles.calls.openChat")}
                onClick={onOpenChat}
                className="dm-touch-target rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <ArrowUpRight />
              </Button>
            </Tip>
          ) : null}
        </div>
      </div>

      {call.reason ? <p className="m-0 text-xs leading-relaxed text-foreground/90 select-text">{call.reason}</p> : null}

      {call.dims ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {DIMENSIONS.map((d) => {
            const val = call.dims?.[d];
            if (val === undefined) return null;
            return (
              <span
                key={d}
                className="inline-flex items-center gap-1 rounded-md bg-secondary/45 px-1.5 py-0.5 text-caption tabular-nums ring-1 ring-inset ring-border"
              >
                <span className="text-muted-foreground">{t(`dispatch:roles.dims.${d}`)}</span>
                <span className="font-mono font-semibold text-foreground">{val}</span>
              </span>
            );
          })}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="text-caption text-muted-foreground">{t("dispatch:roles.calls.leadScore")}</span>
            <span
              className={cn(
                "inline-flex h-5 items-center rounded-md px-1.5 font-mono text-caption font-semibold tabular-nums ring-1 ring-inset",
                SCORE_TONE[scoreTone(call.score)],
              )}
            >
              {call.score !== undefined ? call.score : t("dispatch:roles.unrated")}
            </span>
          </span>

          <span className="inline-flex items-center gap-1.5">
            <span className="text-caption text-muted-foreground">{t("dispatch:roles.calls.ownerScore")}</span>
            {!editing ? (
              <>
                <span
                  data-owner-score={call.ownerScore ?? ""}
                  className={cn(
                    "inline-flex h-5 items-center rounded-md px-1.5 font-mono text-caption font-semibold tabular-nums ring-1 ring-inset",
                    SCORE_TONE[scoreTone(call.ownerScore)],
                  )}
                >
                  {call.ownerScore !== undefined ? call.ownerScore : t("dispatch:roles.unrated")}
                </span>
                <Tip label={rateLabel}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    data-rate-call={call.id}
                    aria-label={rateLabel}
                    onClick={openEditor}
                    className="dm-touch-target rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
                  >
                    <Star />
                  </Button>
                </Tip>
              </>
            ) : (
              <span className="inline-flex items-center gap-1">
                <Input
                  autoFocus
                  type="number"
                  min={0}
                  max={100}
                  step={1}
                  value={draft}
                  data-rate-input={call.id}
                  aria-label={t("dispatch:roles.calls.scoreRange")}
                  placeholder={t("dispatch:roles.calls.scorePlaceholder")}
                  onChange={(e) => setDraft(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void submit();
                    }
                    if (e.key === "Escape") setEditing(false);
                  }}
                  className="h-6 w-20 px-1.5 font-mono text-base tabular-nums select-text sm:text-xs"
                />
                <Tip label={t("dispatch:roles.calls.submitScore")}>
                  <Button
                    type="button"
                    size="icon-xs"
                    data-rate-submit={call.id}
                    aria-label={t("dispatch:roles.calls.submitScore")}
                    disabled={parsed === undefined || ratingPending}
                    onClick={() => void submit()}
                    className="dm-touch-target rounded-sm"
                  >
                    {ratingPending ? <LoaderCircle className="animate-spin" /> : <Check />}
                  </Button>
                </Tip>
                <Tip label={t("dispatch:roles.calls.cancelScore")}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t("dispatch:roles.calls.cancelScore")}
                    disabled={ratingPending}
                    onClick={() => setEditing(false)}
                    className="dm-touch-target rounded-sm text-muted-foreground"
                  >
                    <X />
                  </Button>
                </Tip>
              </span>
            )}
          </span>
        </div>

        <div className="flex items-center gap-2 font-mono text-caption text-muted-foreground tabular-nums">
          {mins !== undefined ? <span>{t("dispatch:roles.calls.duration", { minutes: mins })}</span> : null}
          {call.used !== undefined ? <span>{t("dispatch:roles.calls.used", { used: tokens(call.used) })}</span> : null}
        </div>
      </div>
    </article>
  );
}

export function RolesCallsView({
  calls,
  roles,
  agentSettings,
  ratingPending,
  onRate,
}: {
  calls: readonly RoleCall[];
  roles: readonly Role[];
  agentSettings: readonly AgentSettings[] | undefined;
  ratingPending: boolean;
  onRate(id: string, score: number): Promise<boolean>;
}) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const allSessions = useAllSessions();

  const ordered = useMemo(() => recentCallsDescending(calls), [calls]);
  const roleMap = useMemo(() => new Map(roles.map((r) => [r.code, r.name])), [roles]);
  const sessionIds = useMemo(() => new Set((allSessions ?? []).map((s) => s.id)), [allSessions]);

  if (ordered.length === 0) {
    return (
      <p className="m-0 rounded-xl bg-secondary/25 px-4 py-12 text-center text-xs text-muted-foreground ring-1 ring-inset ring-border">
        {t("dispatch:roles.emptyCalls")}
      </p>
    );
  }

  return (
    <div data-roles-calls="" className="flex flex-col gap-2">
      {ordered.map((c) => (
        <CallCard
          key={c.id}
          call={c}
          roleName={roleMap.get(c.role)}
          agentInfo={agentSettings?.find((a) => a.id === c.agent)}
          canOpen={sessionIds.has(c.id)}
          ratingPending={ratingPending}
          onOpenChat={() => openPanel(chatPanelId(c.id))}
          onRate={(score) => onRate(c.id, score)}
        />
      ))}
    </div>
  );
}
