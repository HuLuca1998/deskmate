import { Check, ChevronRight, Circle, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { PlanEntry } from "../../../../server/src/contract/chat/events.ts";
import { useT } from "../../i18n/use-t.ts";
import { planProgress } from "./chat-panels.ts";

/** agent 的计划（ACP plan）：对话里的卡片，和这一轮还在跑时钉在输入框上方的那张 */

function Entries({ entries }: { entries: readonly PlanEntry[] }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px]">
      {entries.map((e, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 计划每次整张换，位置就是身份
        <li key={i} className="flex items-start gap-2">
          {e.status === "completed" ? (
            <Check className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
          ) : e.status === "in_progress" ? (
            <LoaderCircle
              className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
              aria-hidden
            />
          ) : (
            <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/50" aria-hidden />
          )}
          <span
            className={cn(
              "min-w-0 break-words select-text",
              e.status === "completed" && "text-muted-foreground line-through decoration-muted-foreground/40",
              e.status === "pending" && "text-muted-foreground",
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
    <section data-plan aria-label={t("chat:plan.title")} className="rounded-lg px-3 py-2.5 ring-1 ring-border">
      <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-muted-foreground">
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
        className="relative mx-auto w-full max-w-[760px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-hidden rounded-xl bg-card/80 shadow-tile ring-1 ring-border motion-reduce:animate-none"
      >
        <i
          aria-hidden
          className="absolute inset-x-0 top-0 h-0.5 origin-left bg-primary transition-transform duration-(--dur-3) ease-(--ease-out-soft)"
          style={{ transform: `scaleX(${total > 0 ? done / total : 0})` }}
        />
        <button
          type="button"
          title={label}
          aria-label={label}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <ChevronRight
            className={cn("size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)", open && "rotate-90")}
            aria-hidden
          />
          <span className="shrink-0 font-medium">{t("chat:plan.title")}</span>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {done}/{total}
          </span>
          {!open && current ? <span className="min-w-0 truncate text-muted-foreground">{current.content}</span> : null}
        </button>
        {open ? (
          <div className="max-h-40 animate-[enter-fade_var(--dur-1)_var(--ease-out-soft)_backwards] overflow-y-auto overscroll-contain px-3 pb-2.5 pl-8.5 motion-reduce:animate-none">
            <Entries entries={entries} />
          </div>
        ) : null}
      </section>
    </div>
  );
}
