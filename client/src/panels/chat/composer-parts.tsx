import { CornerDownLeft, ListOrdered, Paperclip, X } from "lucide-react";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { Attachment } from "../../../../server/src/contract/chat/attachments.ts";
import type { ConfigOption } from "../../../../server/src/contract/chat/views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { type configWords, percent, tokens } from "./chat-panels.ts";

/** 输入框的几块零件：排着的几句、上下文用量、配置项的取值 */

/** 排着等这一轮跑完再发的一句（带着它的附件） */
export interface QueuedMessage {
  id: number;
  text: string;
  files: Attachment[];
}

/**
 * 排着的几句（AI Elements 的 Queue）：贴在输入框上沿，一句一行；点字拿回框里改，叉掉就不发。
 * 只在有排着的时才出现，出现时淡入，不占平时的位置。
 */
export function QueueList({
  queue,
  onEdit,
  onRemove,
}: {
  queue: readonly QueuedMessage[];
  onEdit(id: number): void;
  onRemove(id: number): void;
}) {
  const { t } = useT();
  return (
    <section
      data-composer-queue=""
      aria-label={t("chat:composer.queueTitle")}
      className="mx-4 mb-[-14px] flex animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-0.5 rounded-t-2xl bg-secondary/70 px-3 pt-2 pb-[18px] ring-1 ring-border"
    >
      <span className="flex items-center gap-1.5 text-caption text-muted-foreground">
        <ListOrdered className="size-3.5" aria-hidden />
        {t("chat:composer.queueTitle")}
      </span>
      {queue.map((q, i) => (
        <div key={q.id} className="group/q flex h-7 min-w-0 items-center gap-2 text-body">
          <span className="w-4 shrink-0 text-center text-caption text-muted-foreground tabular-nums">{i + 1}</span>
          <Tip label={t("chat:composer.queueEdit")}>
            <button
              type="button"
              onClick={() => onEdit(q.id)}
              className="min-w-0 flex-1 cursor-pointer truncate rounded-md text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              {q.text || (q.files.length ? t("chat:attach.count", { count: q.files.length }) : "")}
              {q.text && q.files.length ? (
                <span className="ml-1.5 text-caption text-muted-foreground tabular-nums">
                  <Paperclip className="mr-0.5 inline size-3 align-[-1px]" aria-hidden />
                  {q.files.length}
                </span>
              ) : null}
            </button>
          </Tip>
          <Tip label={t("chat:composer.queueEdit")}>
            <button
              type="button"
              aria-label={t("chat:composer.queueEdit")}
              onClick={() => onEdit(q.id)}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-0 outline-none group-hover/q:opacity-100 hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:opacity-100"
            >
              <CornerDownLeft className="size-3.5" />
            </button>
          </Tip>
          <Tip label={t("chat:composer.queueRemove")}>
            <button
              type="button"
              aria-label={t("chat:composer.queueRemove")}
              onClick={() => onRemove(q.id)}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-3.5" />
            </button>
          </Tip>
        </div>
      ))}
    </section>
  );
}

/**
 * 上下文用量（AI Elements 的 Context）：一根短条 + 百分比，悬停摊开用了多少、还剩多少；
 * 原来的小圆环在 10% 时像一个在转的加载圈（找茬 C28），换成横条。
 */
export function ContextMeter({ used, size, label }: { used: number; size: number; label: string }) {
  const { t } = useT();
  const pct = percent(used, size);
  const tone = pct >= 90 ? "text-destructive" : pct >= 75 ? "text-warn" : "text-muted-foreground";
  return (
    <HoverCard>
      <HoverCardTrigger
        delay={150}
        closeDelay={100}
        render={
          <button
            type="button"
            data-composer-usage=""
            aria-label={label}
            className={cn(
              "flex h-7 shrink-0 cursor-default items-center gap-1.5 rounded-full px-2 text-caption tabular-nums outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring",
              tone,
            )}
          />
        }
      >
        <span className="relative h-1 w-5 overflow-hidden rounded-full bg-current/20" aria-hidden>
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-current"
            style={{ width: `${Math.max(4, pct)}%` }}
          />
        </span>
        {t("chat:composer.context", { percent: pct })}
      </HoverCardTrigger>
      <HoverCardContent side="top" align="end" sideOffset={8} className="flex w-64 flex-col gap-2.5 rounded-xl p-3">
        <div className="flex items-baseline justify-between gap-3 text-body">
          <span className="font-medium">{t("chat:composer.contextTitle")}</span>
          <span className="text-caption text-muted-foreground tabular-nums">
            {tokens(used)} / {tokens(size)}
          </span>
        </div>
        <Progress value={pct} aria-label={label} />
        <div className="flex justify-between text-caption text-muted-foreground tabular-nums">
          <span>{pct}%</span>
          <span>{t("chat:composer.contextLeft", { left: tokens(Math.max(0, size - used)) })}</span>
        </div>
        {pct >= 75 ? <p className="m-0 text-caption leading-snug text-warn">{t("chat:composer.contextFull")}</p> : null}
      </HoverCardContent>
    </HoverCard>
  );
}

/** 一个配置项的几个取值（单选）：底下一排的下拉和「更多设置」的子菜单共用 */
export function Choices({
  option,
  words,
  onConfig,
}: {
  option: ConfigOption;
  words: ReturnType<typeof configWords>;
  onConfig(id: string, value: string): void;
}) {
  return (
    <DropdownMenuRadioGroup
      value={option.value}
      onValueChange={(v) => typeof v === "string" && v !== option.value && onConfig(option.id, v)}
    >
      {option.choices.map((c) => (
        <DropdownMenuRadioItem key={c.value} value={c.value} closeOnClick className="items-start rounded-lg py-1.5">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-body">{words.value(option, c.value)}</span>
            {c.description ? (
              <span className="line-clamp-2 text-caption leading-snug text-muted-foreground">{c.description}</span>
            ) : null}
          </span>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}
