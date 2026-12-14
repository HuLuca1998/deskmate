import { ArrowUp, ChevronDown, LoaderCircle, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";
import type { ConfigOption, Usage } from "../../../../server/src/contract/chat/views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { configPills, configWords, percent, tokens } from "./chat-panels.ts";

/**
 * 底部输入区：输入框一直能打字（这一轮跑着也能先写下一句），回车发出、Shift+回车换行、输入法选字时的回车不算；
 * 跑着时发送键换成停止。agent 还在起进程时回车（或点发送）先排着，发送键转圈，起好了自动发出去，不吞这一下。框里底下一排是模型、模式这些配置项、上下文用量和发送。
 * 输入框随内容长高用 CSS 的 field-sizing，不在脚本里量高度。
 */
export function Composer({
  agent,
  running,
  ready,
  starting,
  config,
  usage,
  onSend,
  onCancel,
  onConfig,
}: {
  agent: string;
  running: boolean;
  /** 能发（不在启动、不在发送中） */
  ready: boolean;
  /** agent 还在起进程：这时按回车先排着，起好了自动发 */
  starting: boolean;
  config: readonly ConfigOption[];
  usage: Usage | undefined;
  onSend(text: string): Promise<boolean>;
  onCancel(): void;
  onConfig(id: string, value: string): void;
}) {
  const { t } = useT();
  const compact = useCompact();
  const words = configWords(t);
  const [text, setText] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const [queued, setQueued] = useState(false);
  const has = text.trim().length > 0;
  const can = ready && !running && has;
  const send = async () => {
    if (!can) {
      // 还在起进程：记下，起好了再发。上一条还在发、或者跑着时照旧不理——
      // 只认「起进程」：发送刚结束、running 还没推过来的那一下，排着的会被当成回合中途发出去
      if (starting && !running && has) setQueued(true);
      return;
    }
    const value = text.trim();
    setText("");
    if (!(await onSend(value))) setText((now) => now || value);
  };
  // 排着的那句：起好了就发；字删光了就不排了
  // biome-ignore lint/correctness/useExhaustiveDependencies: send 每次渲染都是新的，只按这几样变化触发
  useEffect(() => {
    if (!queued) return;
    if (!has) setQueued(false);
    else if (ready && !running) {
      setQueued(false);
      void send();
    }
  }, [queued, ready, running, has]);
  const pct = usage ? percent(usage.used, usage.size) : 0;
  const usageLabel = usage
    ? t("chat:composer.usage", { used: tokens(usage.used), size: tokens(usage.size), percent: pct })
    : "";
  const pills = configPills(config, words);
  return (
    <div className={cn("shrink-0 px-4 pb-4", compact && "px-3 pb-[max(0.75rem,var(--safe-bottom))]")}>
      <div className="mx-auto w-full max-w-[760px]">
        {/* 一整块：上面打字，下面一排是模型、模式这些配置、上下文用量和发送（AI Elements 的 Prompt Input，product.md 第 142 条） */}
        <InputGroup
          data-composer=""
          className="dm-lit rounded-[22px] border-border bg-card shadow-composer transition-[box-shadow,border-color] duration-(--dur-2) has-[[data-slot=input-group-control]:focus-visible]:border-primary-border has-[[data-slot=input-group-control]:focus-visible]:ring-0 has-[[data-slot=input-group-control]:focus-visible]:shadow-composer-focus dark:bg-card"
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
              {pills.map(({ option, label }) => (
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
                      <span className="truncate">{label}</span>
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
                      <DropdownMenuRadioGroup
                        value={option.value}
                        onValueChange={(v) => typeof v === "string" && v !== option.value && onConfig(option.id, v)}
                      >
                        {option.choices.map((c) => (
                          <DropdownMenuRadioItem
                            key={c.value}
                            value={c.value}
                            className="items-start rounded-lg py-1.5"
                          >
                            <span className="flex min-w-0 flex-col gap-0.5">
                              <span className="truncate text-body">{words.value(option, c.value)}</span>
                              {c.description ? (
                                <span className="line-clamp-2 text-caption leading-snug text-muted-foreground">
                                  {c.description}
                                </span>
                              ) : null}
                            </span>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              ))}
            </div>
            {usage ? (
              <Tip label={usageLabel}>
                <span
                  data-composer-usage=""
                  role="img"
                  aria-label={usageLabel}
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 px-1.5 text-caption tabular-nums",
                    pct >= 90 ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  <UsageRing percent={pct} />
                  {compact ? null : t("chat:composer.context", { percent: pct })}
                </span>
              </Tip>
            ) : null}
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
                  disabled={!can && (ready || !has || queued)}
                  aria-busy={queued || undefined}
                  onClick={() => {
                    void send();
                    area.current?.focus();
                  }}
                  className={cn("dm-press rounded-full disabled:opacity-35", compact && "size-11")}
                >
                  {queued ? <LoaderCircle className="animate-spin" /> : <ArrowUp className="size-4" />}
                </InputGroupButton>
              </Tip>
            )}
          </InputGroupAddon>
        </InputGroup>
      </div>
    </div>
  );
}

/** 上下文用量的小圆环：静态的描边比例，不做动画 */
function UsageRing({ percent: pct }: { percent: number }) {
  const r = 5.25;
  const c = 2 * Math.PI * r;
  const filled = Math.max(0, Math.min(100, pct)) / 100;
  return (
    <svg viewBox="0 0 14 14" className="size-3.5 -rotate-90" aria-hidden>
      <circle cx="7" cy="7" r={r} fill="none" stroke="currentColor" strokeOpacity={0.22} strokeWidth={1.75} />
      <circle
        cx="7"
        cy="7"
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeDasharray={`${c * filled} ${c}`}
      />
    </svg>
  );
}
