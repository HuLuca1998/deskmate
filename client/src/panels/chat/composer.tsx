import { ArrowUp, ChevronDown, LoaderCircle, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { ConfigOption, Usage } from "../../../../server/src/contract/chat/views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { configPills, configWords, percent, tokens } from "./chat-panels.ts";

/**
 * 底部输入区：输入框一直能打字（这一轮跑着也能先写下一句），回车发出、Shift+回车换行、输入法选字时的回车不算；
 * 跑着时发送键换成停止。agent 还在起进程时回车（或点发送）先排着，发送键转圈，起好了自动发出去，不吞这一下。下面一行是模型、模式这些配置项和上下文用量。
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
  return (
    <div className={cn("shrink-0 px-4 pb-3", compact && "px-3 pb-[max(0.75rem,var(--safe-bottom))]")}>
      <div className="mx-auto w-full max-w-[760px]">
        <div className="flex items-end gap-2 rounded-xl bg-card px-2.5 py-2 shadow-tile ring-1 ring-border transition-shadow duration-(--dur-1) focus-within:ring-primary/50">
          <textarea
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
              "max-h-48 flex-1 resize-none bg-transparent px-1 py-1 text-body leading-[1.55] outline-none select-text [field-sizing:content] placeholder:text-placeholder",
              compact ? "min-h-11 py-2.5" : "min-h-7",
            )}
          />
          {running ? (
            <Tip label={t("chat:composer.stop")}>
              <Button
                variant="secondary"
                size={compact ? "icon" : "icon-sm"}
                aria-label={t("chat:composer.stop")}
                onClick={onCancel}
                className={cn(compact ? "size-11 rounded-lg" : "dm-touch-target rounded-md")}
              >
                <Square className="size-3 fill-current" />
              </Button>
            </Tip>
          ) : (
            <Tip label={t("chat:composer.send")} shortcut="⏎">
              <Button
                size={compact ? "icon" : "icon-sm"}
                aria-label={t("chat:composer.send")}
                disabled={!can && (ready || !has || queued)}
                aria-busy={queued || undefined}
                onClick={() => {
                  void send();
                  area.current?.focus();
                }}
                className={cn(compact ? "size-11 rounded-lg" : "dm-touch-target rounded-md")}
              >
                {queued ? <LoaderCircle className="animate-spin" /> : <ArrowUp />}
              </Button>
            </Tip>
          )}
        </div>
        <div
          className={cn(
            "flex items-center gap-0.5 overflow-x-auto overscroll-x-contain px-1 pt-1",
            compact ? "min-h-11" : "h-7 overflow-hidden",
          )}
        >
          {configPills(config, words).map(({ option, label }) => (
            <DropdownMenu key={option.id}>
              <Tip label={words.name(option)}>
                <DropdownMenuTrigger
                  disabled={option.choices.length === 0}
                  aria-label={words.name(option)}
                  className={cn(
                    "dm-press flex max-w-48 shrink-0 items-center gap-1 rounded-sm px-1.5 text-caption text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                    compact ? "min-h-11 rounded-md px-2.5" : "h-6",
                  )}
                >
                  <span className="truncate">{label}</span>
                  <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
                </DropdownMenuTrigger>
              </Tip>
              <DropdownMenuContent side="top" align="start" className="max-w-72 min-w-44">
                <DropdownMenuRadioGroup
                  value={option.value}
                  onValueChange={(v) => typeof v === "string" && v !== option.value && onConfig(option.id, v)}
                >
                  {option.choices.map((c) => (
                    <DropdownMenuRadioItem key={c.value} value={c.value} className="items-start">
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-body">{words.value(option, c.value)}</span>
                        {c.description ? (
                          <span className="line-clamp-2 text-caption text-muted-foreground">{c.description}</span>
                        ) : null}
                      </span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
          {usage ? (
            <Tip label={usageLabel}>
              <span
                className={`ml-auto shrink-0 pl-2 text-caption tabular-nums ${pct >= 90 ? "text-destructive" : "text-muted-foreground"}`}
              >
                {t("chat:composer.context", { percent: pct })}
              </span>
            </Tip>
          ) : null}
        </div>
      </div>
    </div>
  );
}
