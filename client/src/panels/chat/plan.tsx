import { ChevronDown, Circle, CircleCheck, CirclePause, ListTodo, LoaderCircle } from "lucide-react";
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
  // 只有「正在做」的那步是前景色，其余退到次要色：一张卡上不同时出现绿勾、强调色转圈两种颜色
  if (status === "completed") return <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />;
  if (status === "in_progress" && live)
    return <LoaderCircle className="mt-0.5 size-4 shrink-0 animate-spin text-foreground" aria-hidden />;
  if (status === "in_progress")
    return (
      <Tip label={t("chat:plan.stopped")}>
        <CirclePause className="mt-0.5 size-4 shrink-0 text-warn" aria-label={t("chat:plan.stopped")} />
      </Tip>
    );
  return <Circle className="mt-0.5 size-4 shrink-0" aria-hidden />;
}

/**
 * 计划的样子（对话里的、钉在输入框上方的同一个）：照 AI Elements 官网——一行「计划 · 3/3 已完成 ⌄」，
 * 点开是挂在左边一条细竖线下的各步；做完的用圆圈勾、不划删除线，不套卡片（product.md 第 144 条）
 */
function PlanList({ entries, scroll }: { entries: readonly PlanEntry[]; scroll?: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(true);
  const { done, total, current } = planProgress(entries);
  const label = t(open ? "chat:plan.collapse" : "chat:plan.expand");
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex max-w-full items-center gap-2 self-start rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ListTodo className="size-4 shrink-0" aria-hidden />
        <span className="shrink-0 text-foreground">{t("chat:plan.title")}</span>
        <span className="shrink-0 tabular-nums">{t("chat:plan.done", { done, total })}</span>
        <ChevronDown
          className={cn("size-4 shrink-0 transition-transform duration-(--dur-1)", !open && "-rotate-90")}
          aria-hidden
        />
        {!open && current ? <span className="min-w-0 truncate">{current.content}</span> : null}
      </button>
      <Collapse open={open}>
        <ul
          className={cn(
            "m-0 mt-2 ml-2 flex list-none flex-col gap-1.5 border-l border-border py-0.5 pl-4 text-sm",
            scroll && "max-h-40 overflow-y-auto overscroll-contain",
          )}
        >
          {entries.map((e, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 计划每次整张换，位置就是身份
            <li key={i} className="flex items-start gap-2 text-muted-foreground">
              <PlanStepIcon status={e.status} />
              <span className={cn("min-w-0 break-words select-text", e.status === "in_progress" && "text-foreground")}>
                {e.content}
              </span>
            </li>
          ))}
        </ul>
      </Collapse>
    </>
  );
}

export function Plan({ entries }: { entries: readonly PlanEntry[] }) {
  const { t } = useT();
  return (
    <section data-plan aria-label={t("chat:plan.title")} className="flex flex-col">
      <PlanList entries={entries} />
    </section>
  );
}

/** 跑着时钉在输入框上方的计划：和对话里同一个样子，步骤多了自己滚 */
export function PinnedPlan({ entries }: { entries: readonly PlanEntry[] }) {
  const { t } = useT();
  return (
    <div data-pinned-plan className="shrink-0 px-4 pt-2">
      <section
        aria-label={t("chat:plan.title")}
        className="mx-auto flex w-full max-w-[760px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col px-1"
      >
        <PlanList entries={entries} scroll />
      </section>
    </div>
  );
}
