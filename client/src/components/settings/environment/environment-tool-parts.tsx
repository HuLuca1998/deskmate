import { ArrowUpCircle, Check, CircleDashed, Download, ExternalLink, LoaderCircle, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ToolCopy, ToolView } from "../../../../../server/src/contract/environment.ts";
import { useEnvironment } from "../../../hooks/use-environment.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Tip } from "../../tooltip.tsx";
import { envStore } from "./env-store.ts";
import { installable } from "./env-view.ts";

/**
 * 「环境」卡片里共用的小部件：图标动作按钮、左侧状态徽标、缺失项右侧动作。
 */

export function ToolIconBtn(props: {
  icon: React.ReactNode;
  label: string;
  onClick(): void;
  disabled?: boolean;
  tone?: "primary" | "warn" | "danger";
  variant?: "ghost" | "secondary";
}) {
  return (
    <Tip label={props.label}>
      <Button
        size="icon-xs"
        variant={props.variant ?? "ghost"}
        aria-label={props.label}
        disabled={props.disabled}
        onClick={props.onClick}
        className={cn(
          "dm-touch-target shrink-0 rounded-sm",
          props.tone === "primary" && "text-primary hover:bg-primary/12 hover:text-primary",
          props.tone === "warn" && "text-warn hover:bg-warn/15 hover:text-warn",
          props.tone === "danger" && "text-muted-foreground hover:bg-destructive-soft hover:text-destructive",
        )}
      >
        {props.icon}
      </Button>
    </Tip>
  );
}

/** 左侧状态徽标：缺失（虚线）/ 正在装 / 当前份可更新（强调色）/ 已就绪（绿） */
export function StatusMedallion({
  tool,
  activeCopy,
  isBusy,
  picked,
}: {
  tool: ToolView;
  activeCopy: ToolCopy | undefined;
  isBusy: boolean;
  picked: boolean;
}) {
  const { t } = useT();
  if (tool.copies.length === 0) {
    if (isBusy) {
      return (
        <span
          role="img"
          aria-label={t("settings:env.state.installing")}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_24%,transparent)]"
        >
          <LoaderCircle className="size-4 animate-spin" />
        </span>
      );
    }
    if (picked) {
      return (
        <span
          role="img"
          aria-label={t("settings:env.state.missing")}
          className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/14 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_30%,transparent)]"
        >
          <Download className="size-4" />
        </span>
      );
    }
    return (
      <span
        role="img"
        aria-label={t("settings:env.state.missing")}
        className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-border bg-secondary/35 text-muted-foreground"
      >
        <CircleDashed className="size-4" />
      </span>
    );
  }

  const activeUpdatable = Boolean(activeCopy?.latest && activeCopy.updatable);
  return (
    <span
      role="img"
      aria-label={t(activeUpdatable ? "settings:env.state.update" : "settings:env.state.ok")}
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-lg",
        activeUpdatable
          ? "bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_24%,transparent)]"
          : "bg-ok/12 text-ok shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--ok)_24%,transparent)]",
      )}
    >
      {activeUpdatable ? <ArrowUpCircle className="size-4" /> : <Check className="size-4" />}
    </span>
  );
}

/** 缺失项右侧动作：安装中 / 勾选批量装 / 终端安装 / 官方链接 */
export function MissingActions({ tool, isBusy, picked }: { tool: ToolView; isBusy: boolean; picked: boolean }) {
  const { t } = useT();
  const { terminal } = useEnvironment();
  const name = t(`settings:env.tool.${tool.id}.name`);

  if (isBusy) {
    return (
      <span className="rounded-full bg-primary/12 px-2 py-0.5 text-caption font-medium text-primary">
        {t("settings:env.state.installing")}
      </span>
    );
  }
  if (installable(tool)) {
    const label = t(picked ? "settings:env.unpick" : "settings:env.pick", { name });
    return (
      <Tip label={label}>
        <label className="dm-press-icon dm-touch-target grid size-6 shrink-0 cursor-pointer place-items-center rounded-sm">
          <input
            type="checkbox"
            className="peer sr-only"
            checked={picked}
            aria-label={label}
            onChange={() => envStore.toggle(tool.id)}
          />
          <span
            aria-hidden
            className={cn(
              "grid size-6 place-items-center rounded-sm ring-1 ring-inset transition-colors duration-(--dur-1) peer-focus-visible:ring-2 peer-focus-visible:ring-ring",
              picked
                ? "bg-primary text-primary-foreground ring-primary"
                : "bg-secondary/60 ring-border hover:bg-secondary hover:ring-border-strong",
            )}
          >
            <Check
              className={cn("size-3.5 transition-opacity duration-(--dur-1)", picked ? "opacity-100" : "opacity-0")}
            />
          </span>
        </label>
      </Tip>
    );
  }
  if (tool.terminal) {
    return (
      <ToolIconBtn
        variant="secondary"
        icon={<SquareTerminal />}
        label={t("settings:env.inTerminal", { name })}
        onClick={() => void terminal.run(tool.id, "install")}
      />
    );
  }
  if (tool.link) {
    return (
      <ToolIconBtn
        variant="secondary"
        icon={<ExternalLink />}
        label={t("settings:env.openLink", { name })}
        onClick={() => tool.link && window.open(tool.link, "_blank", "noopener")}
      />
    );
  }
  return null;
}
