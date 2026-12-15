import { ArrowUp, ChevronDown, CornerDownLeft, ListOrdered, SlidersHorizontal, Square, X } from "lucide-react";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import type { ConfigOption, Usage } from "../../../../server/src/contract/chat/views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { configPills, configWords, percent, tokens } from "./chat-panels.ts";
import { loadDraft, saveDraft } from "./drafts.ts";

/**
 * 底部输入区：输入框一直能打字（这一轮跑着也能先写下一句），回车发出、Shift+回车换行、输入法选字时的回车不算；
 * 跑着时发送键换成停止。agent 还在起进程、这一轮还在跑、等你点头时按回车，这句排进框上方的队列（AI Elements 的 Queue），
 * 这一轮跑完依次发出；排着的能拿回框里改、能删（找茬 C03）。框里底下一排是模型、模式这些配置项、上下文用量和发送。
 * 输入框随内容长高用 CSS 的 field-sizing，不在脚本里量高度。
 */
/** 外面往输入框里放一段话（空对话的建议）：放进去、聚焦、光标放末尾，不直接发 */
export interface ComposerHandle {
  fill(text: string): void;
}

export function Composer({
  handle,
  sessionId,
  active,
  fresh,
  agent,
  running,
  ready,
  config,
  usage,
  onSend,
  onCancel,
  onConfig,
}: {
  handle?: Ref<ComposerHandle>;
  sessionId: string;
  /** 这个对话是眼下主人看着的那一栏 */
  active: boolean;
  /** 还没说过话的新对话 */
  fresh: boolean;
  agent: string;
  running: boolean;
  /** 能发（不在启动、不在发送中） */
  ready: boolean;
  config: readonly ConfigOption[];
  usage: Usage | undefined;
  onSend(text: string): Promise<boolean>;
  onCancel(): void;
  onConfig(id: string, value: string): void;
}) {
  const { t } = useT();
  const compact = useCompact();
  const words = configWords(t);
  // 草稿按对话存盘：面板被挤出缓存、刷新后都还在（找茬 C08）
  const [text, setText] = useState(() => loadDraft(sessionId));
  const area = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(
    handle,
    () => ({
      fill(value: string) {
        setText(value);
        requestAnimationFrame(() => {
          const el = area.current;
          if (!el) return;
          el.focus({ preventScroll: true });
          el.setSelectionRange(value.length, value.length);
        });
      },
    }),
    [],
  );
  const latest = useRef(text);
  latest.current = text;
  useEffect(() => {
    const id = setTimeout(() => saveDraft(sessionId, text), 300);
    return () => clearTimeout(id);
  }, [sessionId, text]);
  useEffect(() => () => saveDraft(sessionId, latest.current), [sessionId]);
  // 打开、新建、切到这个对话：焦点直接进输入框，不用再点一下（找茬 C06）。
  // 别的输入框、对话框、菜单里正有焦点时不抢；手机上只在新对话里弹键盘，切换时不弹。
  const freshRef = useRef(fresh);
  freshRef.current = fresh;
  useEffect(() => {
    if (!active || (compact && !freshRef.current)) return;
    const raf = requestAnimationFrame(() => {
      const el = area.current;
      const now = document.activeElement;
      if (!el || now === el) return;
      const busy =
        now instanceof HTMLElement &&
        now !== document.body &&
        (now.matches("input, textarea, select, [contenteditable='true']") ||
          now.closest("[role='dialog'], [role='menu'], [role='alertdialog'], [data-ask-pending]") !== null);
      if (!busy) el.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [active, compact]);
  const [queue, setQueue] = useState<{ id: number; text: string }[]>([]);
  const seq = useRef(0);
  // 刚发出去、这一轮「在跑」还没推过来的那一下：这时不算空闲，不然排着的会被当成回合中途发出去
  const [settling, setSettling] = useState(false);
  useEffect(() => {
    if (running) setSettling(false);
  }, [running]);
  useEffect(() => {
    if (!settling) return;
    const id = setTimeout(() => setSettling(false), 1500);
    return () => clearTimeout(id);
  }, [settling]);
  const has = text.trim().length > 0;
  const free = ready && !running && !settling;
  const can = free && has && queue.length === 0;
  const submit = async (value: string) => {
    setSettling(true);
    const ok = await onSend(value);
    if (!ok) setSettling(false);
    return ok;
  };
  const send = async () => {
    if (!has) return;
    const value = text.trim();
    setText("");
    if (!can) {
      setQueue((q) => [...q, { id: ++seq.current, text: value }]);
      return;
    }
    if (!(await submit(value))) setText((now) => now || value);
  };
  // 空下来了就发排头那句；发不出去就放回框里，不再自己重试
  // biome-ignore lint/correctness/useExhaustiveDependencies: submit 每次渲染都是新的，只按空闲和队列变化触发
  useEffect(() => {
    const head = queue[0];
    if (!free || !head) return;
    setQueue((q) => q.slice(1));
    void submit(head.text).then((ok) => {
      if (!ok) setText((now) => (now ? `${head.text}\n${now}` : head.text));
    });
  }, [free, queue]);
  const takeBack = (id: number) => {
    const q = queue.find((x) => x.id === id);
    if (!q) return;
    setQueue((all) => all.filter((x) => x.id !== id));
    setText((now) => (now ? `${now}\n${q.text}` : q.text));
    area.current?.focus();
  };
  const pct = usage ? percent(usage.used, usage.size) : 0;
  const usageLabel = usage
    ? t("chat:composer.usage", { used: tokens(usage.used), size: tokens(usage.size), percent: pct })
    : "";
  const pills = configPills(config, words);
  const extras = pills.filter((p) => p.extra);
  return (
    <div className={cn("shrink-0 px-4 pb-4", compact && "px-3 pb-[max(0.75rem,var(--safe-bottom))]")}>
      <div className="mx-auto w-full max-w-[760px]">
        {queue.length > 0 ? (
          <QueueList
            queue={queue}
            onEdit={takeBack}
            onRemove={(id) => setQueue((all) => all.filter((x) => x.id !== id))}
          />
        ) : null}
        {/* 一整块：上面打字，下面一排是模型、模式这些配置、上下文用量和发送（AI Elements 的 Prompt Input，product.md 第 142 条） */}
        <InputGroup
          data-composer=""
          className="rounded-[22px] border-border bg-card shadow-composer transition-[box-shadow,border-color] duration-(--dur-2) has-[[data-slot=input-group-control]:focus-visible]:border-foreground/22! has-[[data-slot=input-group-control]:focus-visible]:ring-0! has-[[data-slot=input-group-control]:focus-visible]:shadow-composer-focus dark:bg-card"
        >
          <InputGroupTextarea
            ref={area}
            rows={1}
            enterKeyHint="send"
            value={text}
            placeholder={t("chat:composer.placeholder", { agent })}
            aria-label={t("chat:composer.placeholder", { agent })}
            onChange={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              void send();
            }}
            className={cn(
              "max-h-56 min-h-0 px-4 pt-3.5 pb-1 text-read leading-[1.6] select-text [field-sizing:content] placeholder:text-placeholder",
              compact ? "min-h-12" : "min-h-[52px]",
            )}
          />
          <InputGroupAddon align="block-end" className="gap-1 px-2 pb-2">
            <div
              className={cn(
                "flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none]",
                compact && "min-h-11",
              )}
            >
              {pills
                .filter((p) => !p.extra)
                .map(({ option, label, prefix }) => (
                  <DropdownMenu key={option.id}>
                    <Tip label={words.name(option)}>
                      <DropdownMenuTrigger
                        disabled={option.choices.length === 0}
                        aria-label={words.name(option)}
                        className={cn(
                          "dm-press flex max-w-52 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-normal text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-secondary data-[popup-open]:text-foreground",
                          compact ? "min-h-11" : "h-7",
                        )}
                      >
                        {prefix ? <span className="shrink-0 opacity-70">{prefix}</span> : null}
                        <span className="truncate text-foreground/85">{label}</span>
                        <ChevronDown className="size-3 shrink-0 opacity-55" aria-hidden />
                      </DropdownMenuTrigger>
                    </Tip>
                    <DropdownMenuContent
                      side="top"
                      align="start"
                      sideOffset={8}
                      className="max-w-80 min-w-56 rounded-xl p-1.5"
                    >
                      <DropdownMenuGroup>
                        <DropdownMenuLabel className="px-2 pt-1 pb-1.5 text-caption font-medium text-muted-foreground">
                          {words.name(option)}
                        </DropdownMenuLabel>
                        <Choices option={option} words={words} onConfig={onConfig} />
                      </DropdownMenuGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                ))}
              {extras.length > 0 ? (
                <DropdownMenu>
                  <Tip label={t("chat:config.more")}>
                    <DropdownMenuTrigger
                      aria-label={t("chat:config.more")}
                      className={cn(
                        "dm-press flex shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:bg-secondary data-[popup-open]:text-foreground",
                        compact ? "size-11" : "size-7",
                      )}
                    >
                      <SlidersHorizontal className="size-3.5" aria-hidden />
                    </DropdownMenuTrigger>
                  </Tip>
                  <DropdownMenuContent side="top" align="start" sideOffset={8} className="min-w-60 rounded-xl p-1.5">
                    {extras.map(({ option }) => (
                      <DropdownMenuSub key={option.id}>
                        <DropdownMenuSubTrigger
                          disabled={option.choices.length === 0}
                          className="gap-3 rounded-lg py-1.5"
                        >
                          <span className="min-w-0 flex-1 truncate text-body">{words.name(option)}</span>
                          <span className="max-w-32 shrink-0 truncate text-caption text-muted-foreground">
                            {words.value(option, option.value)}
                          </span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="max-w-80 min-w-56 rounded-xl p-1.5">
                          <Choices option={option} words={words} onConfig={onConfig} />
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
            {usage ? <ContextMeter used={usage.used} size={usage.size} compact={compact} label={usageLabel} /> : null}
            {running ? (
              <Tip label={t("chat:composer.stop")}>
                <InputGroupButton
                  variant="secondary"
                  size="icon-sm"
                  aria-label={t("chat:composer.stop")}
                  onClick={onCancel}
                  className={cn("dm-press rounded-full", compact && "size-11")}
                >
                  <Square className="size-3 fill-current" />
                </InputGroupButton>
              </Tip>
            ) : (
              <Tip label={t("chat:composer.send")} shortcut="⏎">
                <InputGroupButton
                  variant="default"
                  size="icon-sm"
                  aria-label={t("chat:composer.send")}
                  disabled={!has}
                  onClick={() => {
                    void send();
                    area.current?.focus();
                  }}
                  className={cn("dm-press rounded-full disabled:opacity-35", compact && "size-11")}
                >
                  <ArrowUp className="size-4" />
                </InputGroupButton>
              </Tip>
            )}
          </InputGroupAddon>
        </InputGroup>
      </div>
    </div>
  );
}

/**
 * 排着的几句（AI Elements 的 Queue）：贴在输入框上沿，一句一行；点字拿回框里改，叉掉就不发。
 * 只在有排着的时才出现，出现时淡入，不占平时的位置。
 */
function QueueList({
  queue,
  onEdit,
  onRemove,
}: {
  queue: readonly { id: number; text: string }[];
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
              {q.text}
            </button>
          </Tip>
          <Tip label={t("chat:composer.queueEdit")}>
            <button
              type="button"
              aria-label={t("chat:composer.queueEdit")}
              onClick={() => onEdit(q.id)}
              className="dm-touch-target grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground opacity-0 outline-none group-hover/q:opacity-100 hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:opacity-100"
            >
              <CornerDownLeft className="size-3.5" />
            </button>
          </Tip>
          <Tip label={t("chat:composer.queueRemove")}>
            <button
              type="button"
              aria-label={t("chat:composer.queueRemove")}
              onClick={() => onRemove(q.id)}
              className="dm-touch-target grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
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
function ContextMeter({ used, size, compact, label }: { used: number; size: number; compact: boolean; label: string }) {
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
        {compact ? null : t("chat:composer.context", { percent: pct })}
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
function Choices({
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
