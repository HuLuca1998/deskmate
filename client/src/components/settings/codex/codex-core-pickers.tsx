import { Check, ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CodexModel, CodexProvider } from "../../../../../server/src/contract/codex.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Tip } from "../../tooltip.tsx";
import { splitModels } from "./codex-view.ts";

/**
 * Codex 核心配置卡里的下拉选择器：模型表选择菜单与服务商选择菜单。
 */

export function ModelPickerMenu(props: {
  models: readonly CodexModel[];
  value: string;
  disabled: boolean;
  onSelect(slug: string): void;
}) {
  const { t } = useT();
  const { visible, hidden } = splitModels(props.models);
  const current = props.value.trim();

  return (
    <DropdownMenu>
      <Tip label={t("settings:codex.core.model.pick")}>
        <DropdownMenuTrigger
          disabled={props.disabled}
          aria-label={t("settings:codex.core.model.pick")}
          className="dm-press dm-touch-target inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-input bg-secondary/50 text-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
        >
          <ChevronDown className="size-3.5" />
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuItem onClick={() => props.onSelect("")}>
          <span className="flex-1 text-xs text-muted-foreground">{t("settings:codex.core.model.useDefault")}</span>
          {current === "" ? <Check className="size-3.5 text-primary" /> : null}
        </DropdownMenuItem>
        {visible.length > 0 ? <DropdownMenuSeparator /> : null}
        {visible.map((m) => {
          const active = current === m.slug;
          return (
            <DropdownMenuItem
              key={m.slug}
              onClick={() => props.onSelect(m.slug)}
              className="flex items-center justify-between gap-2"
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-xs font-medium">{m.name ?? m.slug}</span>
                {m.name && m.name !== m.slug ? (
                  <span className="truncate font-mono text-2xs text-muted-foreground">{m.slug}</span>
                ) : null}
              </span>
              {active ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
        {hidden.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="text-2xs">{t("settings:codex.core.model.hiddenGroup")}</DropdownMenuLabel>
              {hidden.map((m) => {
                const active = current === m.slug;
                return (
                  <DropdownMenuItem
                    key={m.slug}
                    onClick={() => props.onSelect(m.slug)}
                    className="flex items-center justify-between gap-2 text-muted-foreground"
                  >
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-xs">{m.name ?? m.slug}</span>
                      {m.name && m.name !== m.slug ? (
                        <span className="truncate font-mono text-2xs opacity-80">{m.slug}</span>
                      ) : null}
                    </span>
                    {active ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function ProviderPickerMenu(props: {
  providers: readonly CodexProvider[];
  value: string;
  selected: CodexProvider | undefined;
  disabled: boolean;
  onSelect(id: string): void;
}) {
  const { t } = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={props.disabled}
        aria-label={t("settings:codex.core.provider.pick")}
        className="dm-press dm-touch-target inline-flex h-8 w-full shrink-0 items-center justify-between gap-2 rounded-lg border border-input bg-secondary/45 px-2.5 text-xs font-medium text-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 sm:w-[270px]"
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          {props.value ? (
            <>
              <span className="truncate">{props.selected?.name ?? props.value}</span>
              {props.selected?.name && props.selected.name !== props.selected.id ? (
                <code className="shrink-0 font-mono text-2xs text-muted-foreground">{props.selected.id}</code>
              ) : null}
            </>
          ) : (
            <span className="text-muted-foreground">{t("settings:codex.core.provider.default")}</span>
          )}
        </span>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[270px]">
        <DropdownMenuItem onClick={() => props.onSelect("")} className="flex items-center justify-between gap-2">
          <span className="text-xs">{t("settings:codex.core.provider.default")}</span>
          {props.value === "" ? <Check className="size-3.5 text-primary" /> : null}
        </DropdownMenuItem>
        {props.providers.length > 0 ? <DropdownMenuSeparator /> : null}
        {props.providers.map((p) => {
          const active = props.value === p.id;
          return (
            <DropdownMenuItem
              key={p.id}
              onClick={() => props.onSelect(p.id)}
              className="flex items-center justify-between gap-2"
            >
              <span className="flex min-w-0 flex-col">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <span className="truncate">{p.name ?? p.id}</span>
                  {p.name && p.name !== p.id ? (
                    <code className="font-mono text-2xs font-normal text-muted-foreground">{p.id}</code>
                  ) : null}
                </span>
                {p.baseUrl ? (
                  <span className="truncate font-mono text-2xs text-muted-foreground">{p.baseUrl}</span>
                ) : null}
              </span>
              {active ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
