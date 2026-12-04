import { AlertCircle, Check, ChevronRight, Circle, LoaderCircle, OctagonX, Sparkles } from "lucide-react";
import { memo, useState } from "react";
import { cn } from "@/lib/utils";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { useDuration } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { AskCard } from "./ask.tsx";
import { MarkdownView } from "./markdown-view.tsx";
import { ToolsItem } from "./tools.tsx";

/** 对话里的一条（fold.ts 的 ChatItem）怎么画。条目没变（引用相同）就不重画 */

type Of<K extends ChatItem["kind"]> = Extract<ChatItem, { kind: K }>;

function Thought({ item }: { item: Of<"thought"> }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const active = item.end === undefined;
  const time = useDuration(item.start, item.end);
  // 不 trim：流式时每来一小段都把整段思考扫一遍不划算
  const text = item.text.length > 0;
  const label = active
    ? t("chat:thought.thinking", { duration: time ?? "" })
    : time
      ? t("chat:thought.thoughtFor", { duration: time })
      : t("chat:thought.done");
  return (
    <div>
      <button
        type="button"
        disabled={!text}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex h-7 items-center gap-1.5 rounded-md px-1.5 text-[12.5px] text-muted-foreground transition-colors duration-(--dur-1) outline-none enabled:hover:bg-secondary/60 enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Sparkles aria-hidden className="size-3.5 opacity-70" />
        <span
          className={cn(
            "tabular-nums",
            active && "animate-[dm-breathe_1.8s_ease-in-out_infinite] motion-reduce:animate-none",
          )}
        >
          {label}
        </span>
        {text ? (
          <ChevronRight
            aria-hidden
            className={cn("size-3.5 opacity-50 transition-transform duration-(--dur-1)", open && "rotate-90")}
          />
        ) : null}
      </button>
      {open ? (
        <div className="mt-1 ml-3 max-h-72 animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] overflow-y-auto border-l-2 border-border pl-3 text-[12.5px] leading-relaxed whitespace-pre-wrap text-muted-foreground select-text motion-reduce:animate-none">
          {item.text}
        </div>
      ) : null}
    </div>
  );
}

function Plan({ item }: { item: Of<"plan"> }) {
  const { t } = useT();
  const done = item.entries.filter((e) => e.status === "completed").length;
  return (
    <section aria-label={t("chat:plan.title")} className="rounded-lg px-3 py-2.5 ring-1 ring-border">
      <div className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-muted-foreground">
        {t("chat:plan.title")}
        <span className="tabular-nums">
          {done}/{item.entries.length}
        </span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[12.5px]">
        {item.entries.map((e, i) => (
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
              )}
            >
              {e.content}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STOPS: Record<string, string> = {
  cancelled: "chat:stop.cancelled",
  max_tokens: "chat:stop.maxTokens",
  max_turn_requests: "chat:stop.maxTokens",
  refusal: "chat:stop.refusal",
};

function ErrorRow({ item }: { item: Of<"error"> }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  return (
    <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-[12.5px] text-destructive">
      <button
        type="button"
        disabled={!item.detail}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-start gap-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 break-words">{t(`messages:${item.errorKey}`)}</span>
        {item.detail ? (
          <ChevronRight
            aria-hidden
            className={cn("mt-0.5 size-3.5 shrink-0 opacity-60 transition-transform", open && "rotate-90")}
          />
        ) : null}
      </button>
      {open && item.detail ? (
        <pre className="m-0 mt-1.5 max-h-48 overflow-auto font-mono text-[11px] whitespace-pre-wrap break-all text-foreground/85 select-text">
          {item.detail}
        </pre>
      ) : null}
    </div>
  );
}

export const ItemView = memo(function ItemView({
  item,
  root,
  answering,
  onAnswer,
}: {
  item: ChatItem;
  root: string | undefined;
  answering: boolean;
  onAnswer(id: string, answer: AskAnswer): void;
}) {
  const { t } = useT();
  switch (item.kind) {
    case "user":
      return (
        <div className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-secondary px-3.5 py-2 text-[13.5px] leading-relaxed break-words whitespace-pre-wrap select-text">
          {item.text}
        </div>
      );
    case "text":
      return <MarkdownView blocks={item.blocks} />;
    case "thought":
      return <Thought item={item} />;
    case "tools":
      return <ToolsItem tools={item.tools} root={root} />;
    case "plan":
      return <Plan item={item} />;
    case "ask":
      return <AskCard item={item} pending={answering} onAnswer={onAnswer} />;
    case "stop":
      return (
        <div className="flex items-center gap-1.5 px-1.5 text-[12px] text-muted-foreground">
          <OctagonX className="size-3.5" aria-hidden />
          {t(STOPS[item.stop] ?? "chat:stop.other", { reason: item.stop })}
        </div>
      );
    case "error":
      return <ErrorRow item={item} />;
  }
});
