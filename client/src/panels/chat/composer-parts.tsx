import { CornerDownLeft, CornerUpRight, ListOrdered, Paperclip, X } from "lucide-react";
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/components/ui/dropdown-menu";
import type { Attachment } from "../../../../server/src/contract/chat/attachments.ts";
import type { ConfigOption } from "../../../../server/src/contract/chat/views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import type { configWords } from "./chat-panels.ts";

/** 输入框的几块零件：排着的几句、配置项的取值 */

/** 排着等这一轮跑完再发的一句（带着它的附件） */
export interface QueuedMessage {
  id: number;
  text: string;
  files: Attachment[];
}

/**
 * 排着的几句（AI Elements 的 Queue）：贴在输入框上沿，一句一行；点字拿回框里改，叉掉就不发。
 * 一轮在跑时多一个「引导」：不等这一轮跑完，当场送进去（product.md 第 156 条）。向上拐的箭头是送进上面的对话，
 * 向下拐的是拿回下面的输入框。只在有排着的时才出现，出现时淡入，不占平时的位置。
 */
export function QueueList({
  queue,
  onEdit,
  onSteer,
  onRemove,
}: {
  queue: readonly QueuedMessage[];
  onEdit(id: number): void;
  /** 一轮在跑才给：没有可引导的那一轮时不画这个按钮 */
  onSteer: ((id: number) => void) | undefined;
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
          {onSteer ? (
            <Tip label={t("chat:composer.queueSteer")}>
              <button
                type="button"
                data-queue-steer=""
                aria-label={t("chat:composer.queueSteer")}
                onClick={() => onSteer(q.id)}
                className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <CornerUpRight className="size-3.5" />
              </button>
            </Tip>
          ) : null}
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
