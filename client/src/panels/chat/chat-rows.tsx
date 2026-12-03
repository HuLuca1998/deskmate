import { AlertCircle, CheckCircle2, ChevronRight, Circle, ListTodo, LoaderCircle, Sparkles } from "lucide-react";
import { memo, useState } from "react";
import { cn } from "@/lib/utils";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { useElapsed } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { type ChatRow, splitDuration } from "../../lib/chat-feed.ts";
import { AskCard } from "./ask-card.tsx";
import { MarkdownView } from "./markdown-view.tsx";
import { ToolCard, ToolGroupRow } from "./tool-card.tsx";

function useDurationLabel(start: number | undefined, end?: number): string {
  const { t } = useT();
  const elapsed = useElapsed(start, end);
  const { minutes, seconds } = splitDuration(elapsed);
  return minutes > 0
    ? t("chat:duration.minutesSeconds", { minutes, seconds })
    : t("chat:duration.seconds", { seconds });
}

const UserRow = memo(function UserRow({ item }: { item: Extract<ChatItem, { kind: "user" }> }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[82%] rounded-2xl rounded-br-md bg-secondary/90 px-4 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-foreground shadow-[inset_0_0_0_1px_var(--border)] select-text">
        {item.text}
      </div>
    </div>
  );
});

const TextRow = memo(function TextRow({ item }: { item: Extract<ChatItem, { kind: "text" }> }) {
  return <MarkdownView text={item.text} />;
});

const ThoughtRow = memo(function ThoughtRow({ item }: { item: Extract<ChatItem, { kind: "thought" }> }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const active = item.end === undefined;
  const duration = useDurationLabel(item.start, item.end);
  const hasText = item.text.trim().length > 0;

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        disabled={!hasText}
        aria-expanded={hasText ? open : undefined}
        aria-label={t(open ? "chat:thought.collapse" : "chat:thought.expand")}
        onClick={() => hasText && setOpen((v) => !v)}
        className={cn(
          "inline-flex w-fit items-center gap-1.5 rounded-lg px-1.5 py-0.5 text-xs text-muted-foreground transition-colors duration-(--dur-1) outline-none focus-visible:ring-2 focus-visible:ring-ring",
          hasText && "hover:bg-secondary/55 hover:text-foreground",
          !hasText && "cursor-default",
        )}
      >
        <Sparkles
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 opacity-75",
            active && "animate-[dm-breathe_1.8s_ease-in-out_infinite] motion-reduce:animate-none",
          )}
        />
        <span
          className={cn(
            "tabular-nums",
            active && "animate-[dm-breathe_1.8s_ease-in-out_infinite] motion-reduce:animate-none",
          )}
        >
          {active ? t("chat:thought.thinking", { duration }) : t("chat:thought.thoughtFor", { duration })}
        </span>
        {!active && hasText ? (
          <ChevronRight
            aria-hidden
            className={cn("size-3.5 shrink-0 opacity-65 transition-transform duration-(--dur-1)", open && "rotate-90")}
          />
        ) : null}
      </button>

      {open && hasText ? (
        <div className="max-h-60 overflow-y-auto border-l-2 border-border/80 pl-3.5 text-xs leading-relaxed whitespace-pre-wrap break-words text-muted-foreground/85 select-text">
          {item.text}
        </div>
      ) : null}
    </div>
  );
});

const PlanRow = memo(function PlanRow({ item }: { item: Extract<ChatItem, { kind: "plan" }> }) {
  const { t } = useT();
  const total = item.entries.length;
  const done = item.entries.filter((e) => e.status === "completed").length;
  const ratio = total > 0 ? done / total : 0;

  return (
    <section
      aria-label={t("chat:plan.title")}
      className="flex flex-col gap-2.5 rounded-xl bg-card/80 px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
          <ListTodo className="size-3.5 text-primary" aria-hidden />
          <span>{t("chat:plan.title")}</span>
        </div>
        <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
          {done}/{total}
        </span>
      </div>

      <div className="h-1 w-full overflow-hidden rounded-full bg-secondary">
        <div
          className="h-full w-full origin-left rounded-full bg-ok transition-transform duration-(--dur-2) ease-(--ease-out-soft)"
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>

      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        {(() => {
          const seen = new Map<string, number>();
          return item.entries.map((entry) => {
            const count = (seen.get(entry.content) ?? 0) + 1;
            seen.set(entry.content, count);
            return (
              <li key={`${entry.content}-${count}`} className="flex items-start gap-2 text-[12.5px] leading-snug">
                {entry.status === "completed" ? (
                  <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-ok" aria-hidden />
                ) : entry.status === "in_progress" ? (
                  <LoaderCircle
                    className="mt-0.5 size-3.5 shrink-0 animate-spin text-primary motion-reduce:animate-none"
                    aria-hidden
                  />
                ) : (
                  <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/55" aria-hidden />
                )}
                <span
                  className={cn(
                    "min-w-0 flex-1 break-words select-text",
                    entry.status === "completed" ? "text-muted-foreground" : "text-foreground",
                  )}
                >
                  {entry.content}
                </span>
              </li>
            );
          });
        })()}
      </ul>
    </section>
  );
});

const TurnRow = memo(function TurnRow({ item }: { item: Extract<ChatItem, { kind: "turn" }> }) {
  const { t } = useT();
  const { minutes, seconds } = splitDuration(Math.max(0, item.end - item.start));
  const duration =
    minutes > 0 ? t("chat:duration.minutesSeconds", { minutes, seconds }) : t("chat:duration.seconds", { seconds });

  const stopLabel =
    item.stop === "cancelled"
      ? t("chat:turn.cancelled")
      : item.stop === "max_tokens"
        ? t("chat:turn.maxTokens")
        : item.stop === "refusal"
          ? t("chat:turn.refusal")
          : item.stop === "error"
            ? t("chat:turn.error")
            : undefined;

  return (
    <div className="flex items-center gap-2 pt-1 text-[11px] text-muted-foreground/75 tabular-nums">
      {stopLabel ? <span className={cn(item.stop === "error" && "text-destructive/90")}>{stopLabel}</span> : null}
      {stopLabel ? <span aria-hidden>·</span> : null}
      <span>{t("chat:turn.elapsed", { duration })}</span>
    </div>
  );
});

const ErrorRow = memo(function ErrorRow({ item }: { item: Extract<ChatItem, { kind: "error" }> }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const message = t(`messages:${item.errorKey}`);

  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-xl bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_24%,transparent)]"
    >
      <div className="flex items-start gap-2">
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 leading-relaxed break-words select-text">{message}</span>
        {item.detail ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="shrink-0 font-medium underline decoration-destructive/45 underline-offset-2 hover:decoration-destructive"
          >
            {t(open ? "chat:error.collapseDetail" : "chat:error.expandDetail")}
          </button>
        ) : null}
      </div>
      {open && item.detail ? (
        <pre className="m-0 max-h-48 overflow-auto rounded-lg bg-background/75 px-2.5 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-foreground/90 select-text">
          <code>{item.detail}</code>
        </pre>
      ) : null}
    </div>
  );
});

/** 这一轮在跑且最后一条不是进行中的思考时，底部显示的柔和工作计时 */
export function WorkingRow({ start }: { start: number | undefined }) {
  const { t } = useT();
  const duration = useDurationLabel(start);
  return (
    <div className="flex items-center gap-2 pt-1 text-xs text-muted-foreground">
      <LoaderCircle
        className="size-3.5 shrink-0 animate-spin text-muted-foreground/85 motion-reduce:animate-none"
        aria-hidden
      />
      <span className="animate-[dm-breathe_1.8s_ease-in-out_infinite] tabular-nums motion-reduce:animate-none">
        {t("chat:working", { duration })}
      </span>
    </div>
  );
}

function sameRow(a: ChatRow, b: ChatRow): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "item" && b.kind === "item") return a.item === b.item;
  if (a.kind === "group" && b.kind === "group") {
    return (
      a.key === b.key &&
      a.label === b.label &&
      a.tools.length === b.tools.length &&
      a.tools.every((tool, i) => tool === b.tools[i])
    );
  }
  return false;
}

/** 按 ChatRow 分发绘制，按条目引用比较，流式输出时只重画最后一条 */
export const ChatRowView = memo(
  function ChatRowView({
    row,
    answerPending,
    onAnswer,
  }: {
    row: ChatRow;
    answerPending: boolean;
    onAnswer(id: string, answer: AskAnswer): void;
  }) {
    if (row.kind === "group") return <ToolGroupRow tools={row.tools} label={row.label} />;
    const { item } = row;
    switch (item.kind) {
      case "user":
        return <UserRow item={item} />;
      case "text":
        return <TextRow item={item} />;
      case "thought":
        return <ThoughtRow item={item} />;
      case "tool":
        return <ToolCard item={item} />;
      case "plan":
        return <PlanRow item={item} />;
      case "ask":
        return <AskCard item={item} pending={answerPending} onAnswer={onAnswer} />;
      case "turn":
        return <TurnRow item={item} />;
      case "error":
        return <ErrorRow item={item} />;
    }
  },
  (prev, next) =>
    sameRow(prev.row, next.row) && prev.answerPending === next.answerPending && prev.onAnswer === next.onAnswer,
);
