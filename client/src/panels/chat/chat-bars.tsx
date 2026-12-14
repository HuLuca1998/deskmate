import { Archive, ArchiveRestore, Bot, CornerLeftUp, Target } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Folded } from "../../../../server/src/contract/chat/fold.ts";
import type { SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useDuration } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { turnBusy } from "./chat-panels.ts";
import { cleanSessionTitle } from "./notice.ts";

/**
 * 对话面板的周边条块：可双击改名的标题、状态行、目标按钮、归档条与子对话只读底栏。
 * 从 chat-panel.tsx 拆出以保持单文件精炼（03-code §2）。
 */

export function ChatTitle({ meta, onRename }: { meta: SessionMeta; onRename(title: string): void }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const display = meta.parent ? cleanSessionTitle(meta.title, { step: meta.step, role: meta.role }) : meta.title;
  const title = display || t("chat:untitled");
  if (meta.parent !== undefined) {
    return <span className="min-w-0 truncate px-1 text-body font-semibold text-foreground">{title}</span>;
  }
  if (!editing)
    return (
      <Tip label={t("chat:header.rename")} side="bottom">
        <button
          type="button"
          onDoubleClick={() => setEditing(true)}
          className="dm-press-row min-w-0 truncate rounded-md px-1 text-body font-semibold outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </button>
      </Tip>
    );
  const done = (value: string | undefined) => {
    setEditing(false);
    if (value !== undefined && value.trim() !== meta.title) onRename(value.trim());
  };
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: 双击标题后就是要改它
      autoFocus
      defaultValue={meta.title}
      aria-label={t("chat:header.rename")}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => done(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) done(e.currentTarget.value);
        if (e.key === "Escape") done(undefined);
      }}
      className="h-6 min-w-0 flex-1 rounded-md bg-secondary px-1.5 text-body font-semibold outline-none ring-1 ring-primary/50 select-text"
    />
  );
}

/** 输入框上面的一行：工作中 N 秒 / 等你答复 / 正在启动；没事时留着位置不显示，输入框不跳 */
export function StatusLine({ meta, folded, agent }: { meta: SessionMeta; folded: Folded | undefined; agent: string }) {
  const { t } = useT();
  const running = turnBusy(meta.status, folded?.running ?? false);
  const time = useDuration(running ? folded?.turnStart : undefined);
  const text =
    meta.status === "waiting"
      ? t("chat:status.waiting")
      : meta.status === "starting"
        ? t("chat:status.starting", { agent })
        : running
          ? t("chat:status.working", { duration: time ?? "" })
          : "";
  return (
    <div
      aria-live="polite"
      className={cn(
        "mx-auto flex h-6 w-full max-w-[760px] shrink-0 items-center gap-1.5 px-5.5 text-xs text-muted-foreground transition-opacity duration-(--dur-2)",
        text ? "opacity-100" : "opacity-0",
      )}
    >
      {/* 照 Claude 客户端：一粒强调色小方块，跑着时呼吸、字上扫光；等你答复时是一粒静止的圆点 */}
      {meta.status === "waiting" ? (
        <i aria-hidden className="size-1.5 rounded-full bg-primary" />
      ) : (
        <i aria-hidden className="size-2 rounded-[2px] bg-primary animate-breathe" />
      )}
      <span className={cn("tabular-nums", text && meta.status !== "waiting" && "shimmer")}>{text}</span>
    </div>
  );
}

/** 主对话顶栏的目标入口图标钮：没目标点开设定弹窗，已有目标则展开/收起目标详情 */
export function GoalTrigger({
  hasGoal,
  open,
  compact,
  onClick,
}: {
  hasGoal: boolean;
  open: boolean;
  compact: boolean;
  onClick(): void;
}) {
  const { t } = useT();
  const label = t(hasGoal ? "dispatch:goal.title" : "dispatch:goal.set");
  return (
    <Tip label={label} side="bottom">
      <Button
        data-chat-goal=""
        variant="ghost"
        size={compact ? "icon" : "icon-sm"}
        aria-label={label}
        aria-pressed={hasGoal ? open : undefined}
        onClick={onClick}
        className={cn(
          compact ? "size-11 shrink-0 rounded-lg" : "dm-touch-target shrink-0 rounded-md",
          hasGoal && open
            ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
            : hasGoal
              ? "text-primary-text hover:bg-secondary"
              : "text-muted-foreground hover:bg-secondary hover:text-foreground",
        )}
      >
        <Target className={compact ? "size-4" : undefined} />
      </Button>
    </Tip>
  );
}

/** 归档的对话：输入框的位置换成一条说明和「取消归档」（参考 Claude 桌面版），取消后输入框回来 */
export function ArchivedBar({ onRestore }: { onRestore(): void }) {
  const { t } = useT();
  const compact = useCompact();
  const label = t("chat:archived.restore");
  return (
    <div
      className={cn("shrink-0 px-4 pb-3", compact && "px-3 pb-[max(0.75rem,var(--safe-bottom))]")}
      data-chat-archived
    >
      <div className="mx-auto flex w-full max-w-[760px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] items-center gap-2.5 rounded-xl bg-card/80 py-2 pr-2 pl-3.5 shadow-tile ring-1 ring-border">
        <Archive className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="m-0 min-w-0 flex-1 text-body text-muted-foreground">{t("chat:archived.note")}</p>
        <Tip label={label}>
          <Button
            variant="secondary"
            size="icon-sm"
            aria-label={label}
            onClick={onRestore}
            className="dm-touch-target rounded-md"
          >
            <ArchiveRestore />
          </Button>
        </Tip>
      </div>
    </div>
  );
}

/** 子对话底部只读提示栏：不提供输入框（adr-026 §7），给出回到上级对话的快捷入口 */
export function SubSessionBar({ role, onBack }: { role?: string; onBack(): void }) {
  const { t } = useT();
  const compact = useCompact();
  const label = t("dispatch:tasks.backToParent");
  return (
    <div
      className={cn("shrink-0 px-4 pb-3", compact && "px-3 pb-[max(0.75rem,var(--safe-bottom))]")}
      data-chat-subsession=""
    >
      <div className="mx-auto flex w-full max-w-[760px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] items-center gap-2.5 rounded-xl bg-card/80 py-2 pr-2 pl-3.5 shadow-tile ring-1 ring-border">
        <Bot className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="m-0 min-w-0 flex-1 text-body text-muted-foreground">
          {t("dispatch:tasks.subSessionNote")}
          {role ? <span className="ml-1.5 font-mono text-caption">({role})</span> : null}
        </p>
        <Tip label={label}>
          <Button
            variant="secondary"
            size="icon-sm"
            data-subsession-back=""
            aria-label={label}
            onClick={onBack}
            className="dm-touch-target rounded-md"
          >
            <CornerLeftUp />
          </Button>
        </Tip>
      </div>
    </div>
  );
}
