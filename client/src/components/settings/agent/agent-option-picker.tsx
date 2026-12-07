import { Check, ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { ConfigOption } from "../../../../../server/src/contract/chat/views.ts";
import { useT } from "../../../i18n/use-t.ts";
import type { ConfigWords } from "../../../panels/chat/chat-panels.ts";

/**
 * agent 新对话默认值的通用下拉选择器（adr-019 §2）：
 * 第一项固定为「跟随 agent 默认」（value 置 null），下面列出该配置项的全部可选项与说明。
 */

export interface AgentOptionPickerProps {
  option: ConfigOption;
  /** 当前设定的默认值；undefined 表示跟随 agent 自己的默认 */
  value: string | undefined;
  words: ConfigWords;
  disabled: boolean;
  onSelect(value: string | null): void;
}

export function AgentOptionPicker({ option, value, words, disabled, onSelect }: AgentOptionPickerProps) {
  const { t } = useT();
  const optionName = words.name(option);
  const defaultLabel = option.value ? words.value(option, option.value) : "";
  const selectedLabel = value !== undefined ? words.value(option, value) : undefined;
  const empty = option.choices.length === 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled || empty}
        aria-label={t("settings:agent.pickOption", { name: optionName })}
        className="inline-flex h-8 w-full shrink-0 items-center justify-between gap-2 rounded-lg border border-input bg-secondary/45 px-2.5 text-xs font-medium text-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:w-[270px]"
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {selectedLabel !== undefined ? (
            <span className="truncate">{selectedLabel}</span>
          ) : defaultLabel ? (
            <>
              <span className="shrink-0 text-muted-foreground">{t("settings:agent.followDefaultShort")}</span>
              <span className="truncate text-foreground/85">{defaultLabel}</span>
            </>
          ) : (
            <span className="text-muted-foreground">{t("settings:agent.followDefault")}</span>
          )}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="max-h-80 w-[290px]">
        <DropdownMenuItem
          onClick={() => {
            if (value !== undefined) onSelect(null);
          }}
          className="flex items-center justify-between gap-2"
        >
          <span className="flex min-w-0 flex-col">
            <span className="truncate text-xs font-medium">{t("settings:agent.followDefault")}</span>
            {defaultLabel ? (
              <span className="truncate text-[10.5px] text-muted-foreground">
                {t("settings:agent.agentDefaultIs", { value: defaultLabel })}
              </span>
            ) : null}
          </span>
          {value === undefined ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
        </DropdownMenuItem>

        {option.choices.length > 0 ? <DropdownMenuSeparator /> : null}

        {option.choices.map((choice) => {
          const active = value === choice.value;
          const isAgentDefault = choice.value === option.value;
          const label = words.value(option, choice.value);
          return (
            <DropdownMenuItem
              key={choice.value}
              onClick={() => {
                if (!active) onSelect(choice.value);
              }}
              className="flex items-start justify-between gap-2 py-1.5"
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-medium">{label}</span>
                  {isAgentDefault ? (
                    <span className="shrink-0 rounded bg-secondary px-1 py-0.5 text-[10px] leading-none text-muted-foreground">
                      {t("settings:agent.agentDefaultTag")}
                    </span>
                  ) : null}
                </span>
                {choice.description ? (
                  <span className="line-clamp-2 text-[10.5px] leading-snug text-muted-foreground">
                    {choice.description}
                  </span>
                ) : null}
              </span>
              {active ? <Check className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
