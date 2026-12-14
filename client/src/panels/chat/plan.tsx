import { Check, ChevronRight, Circle, CirclePause, LoaderCircle } from "lucide-react";
import { createContext, useContext, useState } from "react";
import { cn } from "@/lib/utils";
import type { PlanEntry } from "../../../../server/src/contract/chat/events.ts";
import { Collapse } from "../../components/collapse.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { planProgress } from "./chat-panels.ts";

/** agent 的计划（ACP plan）：对话里的卡片，和这一轮还在跑时钉在输入框上方的那张 */

/** 这一轮还在不在跑：停了以后「进行中」那步不再转圈，标成停在这儿（找茬 C04） */
export const PlanLive = createContext(true);

export function PlanStepIcon({ status }: { status: PlanEntry["status"] }) {
  const live = useContext(PlanLive);
  const { t } = useT();
  if (status === "completed") return <Check className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />;
  if (status === "in_progress" && live)
    return <LoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary" aria-hidden />;
  if (status === "in_progress")
    return (
      <Tip label={t("chat:plan.stopped")}>
        <CirclePause className="mt-0.5 size-3.5 shrink-0 text-warn" aria-label={t("chat:plan.stopped")} />
      </Tip>
    );
  return <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
}

function Entries({ entries }: { entries: readonly PlanEntry[] }) {
  const live = useContext(PlanLive);
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-body">
      {entries.map((e, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 计划每次整张换，位置就是身份
        <li key={i} className="flex items-start gap-2">
          <PlanStepIcon status={e.status} />
          <span
            className={cn(
              "min-w-0 break-words select-text",
              e.status === "completed" && "text-muted-foreground line-through decoration-muted-foreground/40",
              e.status === "pending" && "text-muted-foreground",
              e.status === "in_progress" && live && "shimmer",
            )}
          >
            {e.content}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Plan({ entries }: { entries: readonly PlanEntry[] }) {
  const { t } = useT();
  const { done, total } = planProgress(entries);
  return (
    <section data-plan aria-label={t("chat:plan.title")} className="rounded-xl bg-card px-3.5 py-3 shadow-composer">
      <div className="mb-1.5 flex items-center justify-between text-xs font-medium text-muted-foreground">
        {t("chat:plan.title")}
        <span className="tabular-nums">
          {done}/{total}
        </span>
      </div>
      <Entries entries={entries} />
    </section>
  );
}

/**
 * 钉在输入框上方：任务长了往下滚也看得见进度。顶上一条细进度条（只动 scaleX），
 * 点标题行收起成一行，只留眼下在做的那项
 */
export function PinnedPlan({ entries }: { entries: readonly PlanEntry[] }) {
  const { t } = useT();
  const [open, setOpen] = useState(true);
  const { done, total, current } = planProgress(entries);
  const label = t(open ? "chat:plan.collapse" : "chat:plan.expand");
  return (
    <div data-pinned-plan className="shrink-0 px-4 pt-2">
      <section
        aria-label={t("chat:plan.title")}
        className="relative mx-auto w-full max-w-[760px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-hidden rounded-xl bg-card/80 shadow-tile ring-1 ring-border"
      >
        <i
          aria-hidden
          className="absolute inset-x-0 top-0 h-0.5 origin-left bg-primary transition-transform duration-(--dur-3) ease-(--ease-out-soft)"
          style={{ transform: `scaleX(${total > 0 ? done / total : 0})` }}
        />
        <Tip label={label}>
          <button
            type="button"
            aria-label={label}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="dm-press-row flex w-full items-center gap-2 px-3 py-2 text-left text-xs outline-none hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          >
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)",
                open && "rotate-90",
              )}
              aria-hidden
            />
            <span className="shrink-0 font-medium">{t("chat:plan.title")}</span>
            <span className="shrink-0 text-muted-foreground tabular-nums">
              {done}/{total}
            </span>
            {!open && current ? (
              <span className="min-w-0 truncate text-muted-foreground">{current.content}</span>
            ) : null}
          </button>
        </Tip>
        <Collapse open={open}>
          <div className="max-h-40 overflow-y-auto overscroll-contain px-3 pb-2.5 pl-8.5">
            <Entries entries={entries} />
          </div>
        </Collapse>
      </section>
    </div>
  );
}
