import { AlertCircle, Layers, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useT } from "../../i18n/use-t.ts";

interface ChatHeaderProps {
  meta: SessionMeta;
  agentName: string;
  envOpen: boolean;
  renaming: boolean;
  onRename(title: string): void;
  onToggleEnv(): void;
}

/**
 * 对话面板顶栏：左侧可双击重命名的对话标题、agent 标识与关键状态胶囊；
 * 最右侧是「环境」图标按钮，控制右上角环境浮层的展开/收起。
 */
export function ChatHeader({ meta, agentName, envOpen, renaming, onRename, onToggleEnv }: ChatHeaderProps) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(meta.title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setDraft(meta.title);
  }, [meta.title, editing]);

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editing]);

  const commit = () => {
    setEditing(false);
    const next = draft.trim();
    if (next !== meta.title) onRename(next);
  };

  const title = meta.title.trim() || t("chat:untitled");
  const envLabel = t(envOpen ? "chat:header.closeEnvironment" : "chat:header.environment");
  const showStatus =
    meta.status === "starting" || meta.status === "running" || meta.status === "waiting" || meta.status === "error";

  return (
    <header className="relative z-20 flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border/75 bg-background/90 px-4">
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        {editing ? (
          <input
            ref={inputRef}
            value={draft}
            disabled={renaming}
            aria-label={t("chat:header.renameInput")}
            onChange={(e) => setDraft(e.currentTarget.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setDraft(meta.title);
                setEditing(false);
              }
            }}
            className="h-7 min-w-36 max-w-80 flex-1 rounded-md bg-secondary/75 px-2 text-[13.5px] font-semibold text-foreground ring-1 ring-primary/60 outline-none select-text"
          />
        ) : (
          <button
            type="button"
            title={t("chat:header.renameHint")}
            onDoubleClick={() => setEditing(true)}
            className="min-w-0 max-w-[55%] truncate rounded-md px-1 py-0.5 text-left text-[13.5px] font-semibold text-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary/60 focus-visible:ring-2 focus-visible:ring-ring"
          >
            {title}
          </button>
        )}

        <span className="shrink-0 rounded-full bg-secondary/80 px-2 py-0.5 text-[11px] font-medium text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
          {agentName}
        </span>

        {showStatus ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium",
              meta.status === "waiting" && "bg-primary/14 text-primary",
              (meta.status === "running" || meta.status === "starting") && "bg-secondary/80 text-muted-foreground",
              meta.status === "error" && "bg-destructive/12 text-destructive",
            )}
          >
            {meta.status === "waiting" ? (
              <i aria-hidden className="size-1.5 rounded-full bg-primary" />
            ) : meta.status === "error" ? (
              <AlertCircle className="size-3 shrink-0" aria-hidden />
            ) : (
              <LoaderCircle className="size-3 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
            )}
            {t(`chat:status.${meta.status}`)}
          </span>
        ) : null}
      </div>

      <Button
        variant={envOpen ? "secondary" : "ghost"}
        size="icon-sm"
        title={envLabel}
        aria-label={envLabel}
        aria-pressed={envOpen}
        onClick={onToggleEnv}
        className={cn("shrink-0", envOpen ? "text-foreground" : "text-muted-foreground hover:text-foreground")}
      >
        <Layers className="size-4" />
      </Button>
    </header>
  );
}
