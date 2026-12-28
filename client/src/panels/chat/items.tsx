import {
  AlertCircle,
  Bell,
  ChevronDown,
  CornerDownRight,
  CornerUpRight,
  OctagonX,
  Pencil,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { createContext, memo, useContext, useState } from "react";
import { Bubble, BubbleContent } from "@/components/ui/bubble";
import { cn } from "@/lib/utils";
import {
  type Attachment,
  type FileRef as FileRefData,
  findRefs,
} from "../../../../server/src/contract/chat/attachments.ts";
import { allBlocks } from "../../../../server/src/contract/chat/blocks.ts";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { Collapse, OpenChevron } from "../../components/collapse.tsx";
import { Tip, TipButton } from "../../components/tooltip.tsx";
import { useDuration } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { AskCard } from "./ask.tsx";
import { MessageFiles } from "./attach/cards.tsx";
import { blocksSource, errorLine, longMessage } from "./chat-panels.ts";
import { ContextItem } from "./context-item.tsx";
import { CopyButton, MarkdownView } from "./markdown-view.tsx";
import { parseNotice } from "./notice.ts";
import { FileRef } from "./open-file-context.tsx";
import { Plan } from "./plan.tsx";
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
        className="dm-press-row flex h-7 items-center gap-2 rounded-md pr-1 text-body text-muted-foreground outline-none transition-colors duration-(--dur-1) enabled:hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Sparkles aria-hidden className="size-3.5 opacity-70" />
        <span className="tabular-nums">{label}</span>
        {text ? <OpenChevron open={open} className="size-3.5 opacity-50" /> : null}
      </button>
      <Collapse open={open}>
        <div className="pt-1 pb-2">
          <div className="ml-[7px] max-h-72 overflow-y-auto border-l border-border pl-4 text-body leading-relaxed whitespace-pre-wrap text-muted-foreground select-text">
            {item.text}
          </div>
        </div>
      </Collapse>
    </div>
  );
}

const STOPS: Record<string, string> = {
  cancelled: "chat:stop.cancelled",
  max_tokens: "chat:stop.maxTokens",
  max_turn_requests: "chat:stop.maxTokens",
  refusal: "chat:stop.refusal",
  error: "chat:stop.error",
};

function ErrorRow({ item }: { item: Of<"error"> }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { title, more } = errorLine((detail) => t(`messages:${item.errorKey}`, { detail }), item.detail);
  return (
    <div role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-body text-destructive">
      <button
        type="button"
        disabled={!more}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="dm-press-row -mx-1 -my-0.5 flex w-[calc(100%+0.5rem)] items-start gap-2 rounded-md px-1 py-0.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 break-words">{title}</span>
        {more ? <OpenChevron open={open} className="mt-0.5 size-3.5 shrink-0 opacity-60" /> : null}
      </button>
      <Collapse open={open && more}>
        <div className="pt-1.5">
          <pre className="m-0 max-h-48 overflow-auto font-mono text-caption whitespace-pre-wrap break-all text-foreground/85 select-text">
            {item.detail}
          </pre>
        </div>
      </Collapse>
    </div>
  );
}

function NoticeRow({ item }: { item: Of<"notice"> }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const parsed = parseNotice(item.text, item.from);
  const summary =
    parsed.kind === "leadTask"
      ? t("dispatch:notice.leadTask", { preview: parsed.preview })
      : parsed.kind === "helperEvents"
        ? t("dispatch:notice.helperEvents", { count: parsed.count })
        : parsed.kind === "generic"
          ? parsed.preview
          : t(`dispatch:notice.${parsed.kind}`);
  const originLabel = t(parsed.source === "lead" ? "dispatch:notice.fromLead" : "dispatch:notice.fromSystem");
  const Icon = parsed.source === "lead" ? CornerDownRight : Bell;

  return (
    <div data-chat-notice={parsed.kind} className="rounded-lg bg-secondary text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        aria-label={t(open ? "dispatch:notice.collapse" : "dispatch:notice.expand")}
        onClick={() => setOpen((v) => !v)}
        className="dm-press-row flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left outline-none hover:bg-secondary/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <Icon className="size-3.5 shrink-0 opacity-75" aria-hidden />
        <span
          className={cn(
            "shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium ring-1 ring-inset",
            parsed.source === "lead"
              ? "bg-info-soft text-info ring-info-border"
              : "bg-secondary text-muted-foreground ring-border",
          )}
        >
          {originLabel}
        </span>
        <span className="min-w-0 flex-1 truncate text-foreground/85">{summary}</span>
        <OpenChevron open={open} className="size-3.5 shrink-0 opacity-55" />
      </button>
      <Collapse open={open}>
        <div className="px-3 pt-0.5 pb-2">
          <pre className="m-0 max-h-60 overflow-auto font-mono text-caption leading-relaxed break-words whitespace-pre-wrap text-muted-foreground select-text">
            {item.text}
          </pre>
        </div>
      </Collapse>
    </div>
  );
}

export const ItemView = memo(function ItemView({
  item,
  sessionId,
  root,
  answering,
  onAnswer,
  replyEnd,
  question,
  bare,
}: {
  item: ChatItem;
  sessionId: string;
  root: string | undefined;
  answering: boolean;
  onAnswer(id: string, answer: AskAnswer): void;
  /** 一轮回答的最后一段：底下挂「复制」 */
  replyEnd?: boolean;
  /** 这一轮主人说的那条：回答底下的「重试」带着原话和附件再发一遍 */
  question?: Of<"user"> | undefined;
  /** 这条 stop 紧跟在出错提示后面：不再重复一句话，只留「重试」 */
  bare?: boolean;
}) {
  const resend = useContext(Resend);
  const { t } = useT();
  switch (item.kind) {
    case "user":
      return <UserBubble sessionId={sessionId} item={item} />;
    case "notice":
      return <NoticeRow item={item} />;
    case "text":
      return replyEnd ? (
        <div className="group/reply">
          <MarkdownView blocks={item.blocks} />
          {/* Message Actions：照 AI Elements 官网，回答底下一排一直在 */}
          <div className="mt-2 -mb-1 flex h-7 items-center gap-0.5">
            <CopyButton text={blocksSource(allBlocks(item.blocks))} label={t("chat:reply.copy")} />
            {resend && question ? (
              <TipButton
                label={t("chat:reply.retry")}
                variant="ghost"
                size="icon-xs"
                onClick={() => resend(question.text, question.files ?? [])}
                className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
              >
                <RotateCcw />
              </TipButton>
            ) : null}
          </div>
        </div>
      ) : (
        <MarkdownView blocks={item.blocks} />
      );
    case "thought":
      return <Thought item={item} />;
    case "tools":
      return <ToolsItem tools={item.tools} sessionId={sessionId} root={root} />;
    case "plan":
      return <Plan entries={item.entries} />;
    case "ask":
      return <AskCard item={item} pending={answering} onAnswer={onAnswer} />;
    case "context":
      return <ContextItem sources={item.sources} />;
    case "stop": {
      // 没正常结束的一轮（被停下、出错）也能重试：把这一轮主人说的那句连附件再发一遍
      const retry =
        resend && question ? (
          <TipButton
            label={t("chat:reply.retry")}
            variant="ghost"
            size="icon-xs"
            data-turn-retry=""
            onClick={() => resend(question.text, question.files ?? [])}
            className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
          >
            <RotateCcw />
          </TipButton>
        ) : null;
      if (bare) return retry ? <div className="-mt-1.5 flex h-7 items-center">{retry}</div> : null;
      return (
        <div className="flex h-7 items-center gap-1.5 px-1.5 text-xs text-muted-foreground">
          <OctagonX className="size-3.5" aria-hidden />
          {t(STOPS[item.stop] ?? "chat:stop.other", { reason: item.stop })}
          {retry}
        </div>
      );
    }
    case "error":
      return <ErrorRow item={item} />;
  }
});

/** 对话面板给的「把这段话放回输入框」：用户消息底下的「编辑」用，附件一起放回去 */
export const RefillComposer = createContext<((text: string, files: readonly Attachment[]) => void) | null>(null);

/** 对话面板给的「把这句再发一遍」：回答底下的「重试」用；这一轮还在跑时为 null，按钮不出 */
export const Resend = createContext<((text: string, files: readonly Attachment[]) => void) | null>(null);

/**
 * 主人发的话：靠右的气泡（AI Elements 官网的样子），附件摆在气泡上方（adr-033）；底下一排复制、编辑；
 * 长的先收起，点「展开」看全（找茬 C09）。认得出的 @路径 画成能点开的文件名
 */
function UserBubble({ sessionId, item }: { sessionId: string; item: Of<"user"> }) {
  const { text, files = [] } = item;
  const refill = useContext(RefillComposer);
  const { t } = useT();
  const { lines, long } = longMessage(text);
  const [open, setOpen] = useState(false);
  const folded = long && !open;
  const label = open ? t("chat:user.collapse") : t("chat:user.expand", { lines });
  return (
    <div className="flex flex-col items-end gap-1">
      {files.length ? <MessageFiles sessionId={sessionId} files={files} /> : null}
      {text ? (
        <Bubble variant="secondary" align="end" className="max-w-[85%]">
          <BubbleContent
            className={cn(
              "rounded-2xl px-4 py-2.5 text-read leading-relaxed whitespace-pre-wrap select-text",
              folded && "max-h-[18.5rem] overflow-hidden [mask-image:linear-gradient(to_bottom,#000_70%,transparent)]",
            )}
          >
            <WithRefs text={text} refs={item.refs} />
          </BubbleContent>
          {long ? (
            <Tip label={label}>
              <button
                type="button"
                aria-label={label}
                aria-expanded={open}
                onClick={() => setOpen((v) => !v)}
                className="dm-press mt-1 inline-flex h-6 items-center gap-1 self-end rounded-full px-2 text-caption text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-180")} />
                {open ? null : <span className="tabular-nums">{t("chat:user.lines", { lines })}</span>}
              </button>
            </Tip>
          ) : null}
        </Bubble>
      ) : null}
      <div className="flex h-7 items-center gap-0.5">
        {item.steer ? (
          <span data-steered="" className="mr-1 inline-flex items-center gap-1 text-caption text-muted-foreground">
            <CornerUpRight aria-hidden className="size-3.5" />
            {t("chat:user.steered")}
          </span>
        ) : null}
        {text ? <CopyButton text={text} label={t("chat:user.copy")} /> : null}
        {refill ? (
          <TipButton
            label={t("chat:user.edit")}
            variant="ghost"
            size="icon-xs"
            onClick={() => refill(text, files)}
            className="shrink-0 rounded-sm text-muted-foreground hover:text-foreground"
          >
            <Pencil />
          </TipButton>
        ) : null}
      </div>
    </div>
  );
}

/** 正文里服务认出来的 @路径：换成能点开的文件名，别的原样 */
function WithRefs({ text, refs }: { text: string; refs: readonly FileRefData[] | undefined }) {
  if (!refs?.length) return text;
  const known = new Set(refs.map((r) => r.path));
  const out: React.ReactNode[] = [];
  let from = 0;
  for (const r of findRefs(text)) {
    if (!known.has(r.path)) continue;
    const end = r.end;
    out.push(text.slice(from, r.at));
    const path = r.path.replace(/\/$/, "");
    const raw = text.slice(r.at, end);
    out.push(
      <FileRef key={r.at} raw={path} mode="link" fallback={raw}>
        {path.split("/").pop() ?? path}
      </FileRef>,
    );
    from = end;
  }
  out.push(text.slice(from));
  return out;
}
