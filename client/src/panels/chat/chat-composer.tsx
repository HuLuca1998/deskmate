import { ArrowUp, Brain, ChevronDown, Gauge, Settings2, SlidersHorizontal, Sparkles, Square } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { ConfigOption, Usage } from "../../../../server/src/contract/chat/views.ts";
import { useT } from "../../i18n/use-t.ts";
import { formatTokenCount, sortConfigOptions, usagePercent } from "./chat-panels.ts";

interface ChatComposerProps {
  agentName: string;
  running: boolean;
  starting: boolean;
  sending: boolean;
  cancelling: boolean;
  updatingConfig: boolean;
  config: readonly ConfigOption[];
  usage?: Usage;
  onSend(text: string): Promise<boolean>;
  onCancel(): void;
  onChangeConfig(id: string, value: string): void;
}

function configIconOf(category: string | undefined) {
  switch (category) {
    case "model":
      return Sparkles;
    case "mode":
      return SlidersHorizontal;
    case "thought_level":
      return Brain;
    case "speed":
      return Gauge;
    default:
      return Settings2;
  }
}

/** 底部右侧上下文用量小圆环：纯 SVG，悬停展示精确 token 数与百分比 */
function UsageRing({ usage }: { usage: Usage }) {
  const { t } = useT();
  const pct = usagePercent(usage.used, usage.size);
  const r = 7;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - pct / 100);
  const tone = pct >= 90 ? "text-destructive" : pct >= 75 ? "text-warn" : "text-primary";
  const label = t("chat:composer.usageTooltip", {
    used: formatTokenCount(usage.used),
    size: formatTokenCount(usage.size),
    percent: pct,
  });

  return (
    <TooltipProvider delay={200}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              title={label}
              aria-label={label}
              className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary/75 focus-visible:ring-2 focus-visible:ring-ring"
            />
          }
        >
          <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden>
            <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeWidth="2" className="opacity-35" />
            <circle
              cx="9"
              cy="9"
              r={r}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className={tone}
            />
          </svg>
        </TooltipTrigger>
        <TooltipContent side="top" align="end">
          <span className="font-mono tabular-nums">{label}</span>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * 底部输入区（参考 Claude 桌面版底部排版）：
 * 自动长高多行输入框（严格区分输入法组字态 Enter）+ 发送/停止图标按钮 + 下方配置胶囊条与上下文用量圆环。
 */
export function ChatComposer(props: ChatComposerProps) {
  const { t } = useT();
  const [text, setText] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);

  const sortedConfig = useMemo(() => sortConfigOptions(props.config), [props.config]);

  // 自动增高输入框（上限 180px）
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (text.length === 0) {
      el.style.height = "40px";
      return;
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(40, el.scrollHeight))}px`;
  }, [text]);

  const trimmed = text.trim();
  const canSend = !props.running && !props.starting && !props.sending && trimmed.length > 0;

  const submit = async () => {
    if (!canSend) return;
    const payload = trimmed;
    setText("");
    const ok = await props.onSend(payload);
    if (!ok) setText(payload);
  };

  const sendLabel = t("chat:composer.send");
  const stopLabel = t("chat:composer.stop");

  return (
    <div className="shrink-0 bg-background/95 px-4 pt-2 pb-3.5">
      <div className="mx-auto flex w-full max-w-[760px] flex-col gap-1.5">
        <div className="flex flex-col rounded-2xl border border-border/90 bg-card/85 px-3 pt-2.5 pb-2 shadow-tile transition-colors duration-(--dur-1) focus-within:border-primary/55">
          <div className="flex items-end gap-2">
            <textarea
              ref={textareaRef}
              rows={1}
              value={text}
              disabled={props.running}
              placeholder={
                props.running
                  ? t("chat:composer.placeholderRunning")
                  : t("chat:composer.placeholder", { agent: props.agentName })
              }
              aria-label={t("chat:composer.placeholder", { agent: props.agentName })}
              onCompositionStart={() => {
                composingRef.current = true;
              }}
              onCompositionEnd={() => {
                composingRef.current = false;
              }}
              onChange={(e) => setText(e.currentTarget.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || e.shiftKey) return;
                if (composingRef.current || e.nativeEvent.isComposing || e.keyCode === 229) return;
                e.preventDefault();
                void submit();
              }}
              className="max-h-[180px] min-h-[40px] flex-1 resize-none bg-transparent px-1 py-1.5 text-[13.5px] leading-relaxed text-foreground placeholder:text-muted-foreground/75 outline-none select-text disabled:cursor-not-allowed disabled:opacity-65"
            />

            {props.running ? (
              <Button
                variant="destructive"
                size="icon"
                title={stopLabel}
                aria-label={stopLabel}
                disabled={props.cancelling}
                onClick={props.onCancel}
                className="mb-0.5 size-8 shrink-0 rounded-xl"
              >
                <Square className="size-3.5 fill-current" />
              </Button>
            ) : (
              <Button
                variant="default"
                size="icon"
                title={sendLabel}
                aria-label={sendLabel}
                disabled={!canSend}
                onClick={() => void submit()}
                className="mb-0.5 size-8 shrink-0 rounded-xl"
              >
                <ArrowUp className="size-4" />
              </Button>
            )}
          </div>
        </div>

        {/* 下方配置胶囊条 + 最右侧上下文用量圆环 */}
        {sortedConfig.length > 0 || props.usage ? (
          <div className="flex items-center justify-between gap-2 px-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              {sortedConfig.map((opt) => {
                const Icon = configIconOf(opt.category);
                const activeChoice = opt.choices.find((c) => c.value === opt.value);
                const ariaLabel = t("chat:composer.configLabel", { name: opt.name });
                return (
                  <DropdownMenu key={opt.id}>
                    <DropdownMenuTrigger
                      disabled={props.updatingConfig || opt.choices.length === 0}
                      title={ariaLabel}
                      aria-label={ariaLabel}
                      className="inline-flex h-6 max-w-44 items-center gap-1 rounded-full px-2 text-[11.5px] font-medium text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary/80 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                    >
                      <Icon className="size-3 shrink-0 opacity-75" aria-hidden />
                      <span className="truncate">{activeChoice?.name ?? opt.value}</span>
                      <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent side="top" align="start" className="min-w-48 max-w-72">
                      <DropdownMenuRadioGroup
                        value={opt.value}
                        onValueChange={(value) => {
                          if (value && value !== opt.value) props.onChangeConfig(opt.id, value);
                        }}
                      >
                        {opt.choices.map((choice) => (
                          <DropdownMenuRadioItem key={choice.value} value={choice.value} className="items-start py-1.5">
                            <div className="flex min-w-0 flex-col gap-0.5">
                              <span className="truncate text-xs font-medium">{choice.name}</span>
                              {choice.description ? (
                                <span className="line-clamp-2 text-[11px] text-muted-foreground">
                                  {choice.description}
                                </span>
                              ) : null}
                            </div>
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                );
              })}
            </div>

            {props.usage ? <UsageRing usage={props.usage} /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
