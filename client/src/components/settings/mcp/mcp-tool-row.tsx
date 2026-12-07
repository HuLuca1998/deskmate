import { ChevronDown, ChevronsUpDown, Eye, Globe, Laptop } from "lucide-react";
import { useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type { McpToolView, ToolApproval, ToolEffect } from "../../../../../server/src/contract/mcp.ts";
import { useT } from "../../../i18n/use-t.ts";

const EFFECTS: readonly ToolEffect[] = ["read", "local", "outward"];

const EFFECT_META: Record<ToolEffect, { icon: typeof Eye; tint: string }> = {
  read: { icon: Eye, tint: "text-ok" },
  local: { icon: Laptop, tint: "text-warn" },
  outward: { icon: Globe, tint: "text-destructive" },
};

/** 影响等级下拉胶囊：展示语义图标，展开后每档带一句人话解释 */
function EffectSelect({
  value,
  disabled,
  onChange,
}: {
  value: ToolEffect;
  disabled: boolean;
  onChange(effect: ToolEffect): void;
}) {
  const { t } = useT();
  const CurrentIcon = EFFECT_META[value].icon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={t("mcp:effect.label")}
        title={t("mcp:effect.label")}
        className="inline-flex h-6.5 items-center gap-1 rounded-full bg-secondary/80 pr-1.5 pl-2 text-[11px] font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)] transition-colors duration-(--dur-1) outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
      >
        <CurrentIcon className={cn("size-3 shrink-0", EFFECT_META[value].tint)} aria-hidden />
        <span className="truncate">{t(`mcp:effect.${value}`)}</span>
        <ChevronsUpDown className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => onChange(v as ToolEffect)}>
          {EFFECTS.map((effect) => {
            const Icon = EFFECT_META[effect].icon;
            return (
              <DropdownMenuRadioItem key={effect} value={effect} className="items-start py-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <Icon className={cn("size-3.5 shrink-0", EFFECT_META[effect].tint)} aria-hidden />
                    {t(`mcp:effect.${effect}`)}
                  </span>
                  <small className="text-[11px] leading-snug text-muted-foreground">
                    {t(`mcp:effect.${effect}Note`)}
                  </small>
                </div>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface McpToolRowProps {
  tool: McpToolView;
  serverEnabled: boolean;
  pending: boolean;
  onUpdate(patch: { enabled?: boolean; approval?: ToolApproval; effect?: ToolEffect }): void;
}

/**
 * 单个工具行（适配设置对话框 ~660px 宽度）：
 * 上行左放工具名与 exposedAs、右齐影响等级 / 调用前 / 开关；
 * 下行通栏排说明，不再被右侧控件挤成细条，扫描工具列表更紧凑清晰。
 */
export function McpToolRow({ tool, serverEnabled, pending, onUpdate }: McpToolRowProps) {
  const { t } = useT();
  const [expanded, setExpanded] = useState(false);
  const displayName = tool.title || tool.name;
  const longDesc = tool.description.length > 155 || tool.description.includes("\n");
  const dimmed = !serverEnabled || !tool.enabled;
  const descToggleLabel = t(expanded ? "mcp:tools.collapseDesc" : "mcp:tools.expandDesc");

  return (
    <div className="flex flex-col gap-1 px-3 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 transition-opacity duration-(--dur-1)",
            dimmed && "opacity-55",
          )}
        >
          <span className="truncate text-[12.5px] font-medium text-foreground">{displayName}</span>
          <code
            title={t("mcp:tools.exposedAs", { name: tool.exposedAs })}
            className="max-w-[190px] shrink-0 truncate rounded bg-secondary/80 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground select-text"
          >
            {tool.exposedAs}
          </code>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <EffectSelect value={tool.effect} disabled={pending} onChange={(effect) => onUpdate({ effect })} />
          <ToggleGroup
            variant="outline"
            size="sm"
            spacing={0}
            aria-label={t("mcp:server.approvalLabel")}
            value={[tool.approval]}
            onValueChange={(values) => {
              const next = values.find((v): v is ToolApproval => v === "ask" || v === "auto");
              if (next && next !== tool.approval) onUpdate({ approval: next });
            }}
          >
            <ToggleGroupItem
              value="ask"
              disabled={pending}
              title={t("mcp:approval.ask")}
              aria-label={t("mcp:approval.ask")}
              className="h-6.5 px-2 text-[11px] aria-pressed:bg-accent aria-pressed:text-foreground"
            >
              {t("mcp:approval.askShort")}
            </ToggleGroupItem>
            <ToggleGroupItem
              value="auto"
              disabled={pending}
              title={t("mcp:approval.auto")}
              aria-label={t("mcp:approval.auto")}
              className="h-6.5 px-2 text-[11px] aria-pressed:bg-accent aria-pressed:text-foreground"
            >
              {t("mcp:approval.autoShort")}
            </ToggleGroupItem>
          </ToggleGroup>
          <Switch
            size="sm"
            checked={tool.enabled}
            disabled={pending}
            aria-label={t("mcp:tools.toggle", { name: displayName })}
            onCheckedChange={(enabled) => onUpdate({ enabled })}
          />
        </div>
      </div>

      {tool.description ? (
        <div className={cn("flex items-start gap-1 transition-opacity duration-(--dur-1)", dimmed && "opacity-55")}>
          <p
            className={cn(
              "m-0 min-w-0 flex-1 text-[11.5px] leading-relaxed text-muted-foreground select-text",
              !expanded && longDesc && "line-clamp-2",
            )}
          >
            {tool.description}
          </p>
          {longDesc ? (
            <button
              type="button"
              title={descToggleLabel}
              aria-label={descToggleLabel}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="mt-0.5 grid size-5 shrink-0 place-items-center rounded text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown
                className={cn(
                  "size-3.5 transition-transform duration-(--dur-2) ease-out-soft",
                  expanded && "rotate-180",
                )}
              />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
