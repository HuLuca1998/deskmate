import {
  Braces,
  Check,
  ChevronRight,
  Code2,
  FileCheck2,
  FileDiff,
  FileText,
  LoaderCircle,
  Minus,
  Plug,
  Redo2,
  Undo2,
  X,
} from "lucide-react";
import { memo, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { appendBlocks, newBlocks } from "../../../../server/src/contract/chat/blocks.ts";
import { isProminent } from "../../../../server/src/contract/chat/dispatch-view.ts";
import { type ToolItem, toolSettled } from "../../../../server/src/contract/chat/fold.ts";
import { pickView, type Receipt, type ToolView, viewSummary } from "../../../../server/src/contract/chat/tool-views.ts";
import * as chatApi from "../../api/chat.ts";
import { Collapse } from "../../components/collapse.tsx";
import { Tip } from "../../components/tooltip.tsx";
import { useAction } from "../../hooks/use-action.ts";
import { useDuration } from "../../hooks/use-chat.ts";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginIcon } from "../../plugins/plugin-icons.ts";
import { DispatchCard } from "./dispatch-card.tsx";
import { JsonTree } from "./json-tree.tsx";
import { CopyButton, MarkdownView } from "./markdown-view.tsx";
import { ReceiptDiffDialog } from "./receipt-diff-dialog.tsx";
import { rawToolData, toolDisplayTitle } from "./tool-views.ts";

/** 工具执行状态小图标（完成 / 失败 / 中止 / 进行中），MCP 卡片与普通工具行共用 */
export function ToolStatusIcon({ tool }: { tool: ToolItem }) {
  const failed = tool.status === "failed" || (tool.exit !== undefined && tool.exit !== 0);
  if (failed) return <X className="size-3.5 shrink-0 text-destructive" aria-hidden />;
  // 做完的勾和计划一样用次要色：一屏不同时出现一排绿勾（product.md 第 144 条）；失败才上色
  if (tool.status === "completed") return <Check className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
  if (toolSettled(tool)) return <Minus className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
  return <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden />;
}

/**
 * MCP 工具卡片视图（adr-028 §3、adr-027 §6.2）：
 * - receipt（回执）：行上直接展示标题、范围、已撤回标记，以及「看改动」「撤回/恢复」图标按钮（不用点开）。
 * - json：可折叠的 JSON 树。
 * - markdown：复用对话正文的 Markdown 渲染。
 * 每种视图都带「原始数据」切换按钮，点开看参数和原始结果。
 */

function useMcpIcon(tool: ToolItem, view: ToolView) {
  const { plugins } = usePlugins();
  const pluginId = tool.call?.plugin;
  const manifest = pluginId ? plugins.find((p) => p.manifest.id === pluginId)?.manifest : undefined;
  const iconName = manifest?.menu[0]?.icon ?? manifest?.views?.[0]?.icon;
  if (iconName) return pluginIcon(iconName);
  switch (view.kind) {
    case "receipt":
      return FileCheck2;
    case "markdown":
      return FileText;
    case "json":
      return Braces;
    default:
      return Plug;
  }
}

function RawSection({ tool }: { tool: ToolItem }) {
  const { t } = useT();
  const raw = useMemo(() => rawToolData(tool), [tool]);
  if (!raw.args && !raw.result) {
    return <span className="text-caption text-muted-foreground">{t("chat:tool.noDetail")}</span>;
  }
  return (
    <div data-tool-raw="" className="flex flex-col gap-1.5">
      {raw.args ? (
        <div className="overflow-hidden rounded-lg bg-secondary/40 ring-1 ring-border/70">
          <div className="flex h-6 items-center justify-between border-b border-border/60 pr-1 pl-2.5 text-2xs text-muted-foreground">
            <span>{t("chat:tool.raw.args")}</span>
            <CopyButton text={raw.args} label={t("chat:tool.copy")} />
          </div>
          <pre className="m-0 max-h-48 overflow-auto px-2.5 py-1.5 font-mono text-caption leading-[1.55] whitespace-pre-wrap break-all select-text">
            <code>{raw.args}</code>
          </pre>
        </div>
      ) : null}
      {raw.result ? (
        <div className="overflow-hidden rounded-lg bg-secondary/40 ring-1 ring-border/70">
          <div className="flex h-6 items-center justify-between border-b border-border/60 pr-1 pl-2.5 text-2xs text-muted-foreground">
            <span>{t("chat:tool.raw.result")}</span>
            <CopyButton text={raw.result} label={t("chat:tool.copy")} />
          </div>
          <pre className="m-0 max-h-56 overflow-auto px-2.5 py-1.5 font-mono text-caption leading-[1.55] whitespace-pre-wrap break-all select-text">
            <code>{raw.result}</code>
          </pre>
        </div>
      ) : null}
    </div>
  );
}

function RawToggleButton({ active, onToggle }: { active: boolean; onToggle(): void }) {
  const { t } = useT();
  const label = active ? t("chat:tool.raw.hide") : t("chat:tool.raw.show");
  return (
    <Tip label={label}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        aria-pressed={active}
        onClick={onToggle}
        className={cn(
          "dm-touch-target shrink-0 rounded-sm",
          active
            ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <Code2 />
      </Button>
    </Tip>
  );
}

function MarkdownCardBody({ text, showRaw, onToggleRaw }: { text: string; showRaw: boolean; onToggleRaw(): void }) {
  const { t } = useT();
  const blocks = useMemo(() => appendBlocks(newBlocks(), text), [text]);
  if (!text.trim()) {
    return <span className="text-caption text-muted-foreground">{t("chat:tool.empty")}</span>;
  }
  return (
    <div data-mcp-markdown="" className="relative overflow-hidden rounded-lg bg-secondary/35 ring-1 ring-border/75">
      <div className="absolute top-1.5 right-1.5 z-10 flex items-center gap-0.5 rounded-md bg-secondary/90 p-0.5 ring-1 ring-border/60">
        <RawToggleButton active={showRaw} onToggle={onToggleRaw} />
        <CopyButton text={text} label={t("chat:tool.copy")} />
      </div>
      <div className="max-h-80 overflow-y-auto px-3 py-2.5 [&>*>*:first-child]:pr-14">
        <MarkdownView blocks={blocks} />
      </div>
    </div>
  );
}

/** 回执行：标题、范围、已撤回标记，以及行上直接可点的「看改动」「撤回/恢复」图标按钮 */
function ReceiptRow({
  tool,
  receipt,
  sessionId,
  root,
}: {
  tool: ToolItem;
  receipt: Receipt;
  sessionId: string;
  root: string | undefined;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [diffOpen, setDiffOpen] = useState(false);
  const undoAction = useAction(chatApi.undoReceipt);
  const Icon = useMcpIcon(tool, { kind: "receipt", receipt });
  const title = toolDisplayTitle(tool, { kind: "receipt", receipt }, root, t("chat:tool.untitled"));
  const isUndone = tool.receipt === "undone";
  const canUndo = receipt.undo && tool.call?.id !== undefined;
  const callId = tool.call?.id;
  const undoLabel = isUndone ? t("chat:tool.receipt.redo") : t("chat:tool.receipt.undo");

  const handleUndo = () => {
    if (!callId || undoAction.pending) return;
    void undoAction.run(sessionId, callId, isUndone ? "redo" : "undo");
  };

  return (
    <div className="min-w-0" data-mcp-card="receipt" data-receipt-state={tool.receipt ?? "active"}>
      <div
        className={cn(
          "flex min-h-8 w-full min-w-0 items-center gap-1.5 rounded-lg bg-card/75 pr-1.5 pl-2.5 ring-1 ring-border transition-colors duration-(--dur-1)",
          isUndone && "bg-secondary/35",
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="dm-press-row flex min-h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Icon aria-hidden className={cn("size-3.5 shrink-0", isUndone ? "text-muted-foreground" : "text-ok")} />
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-body font-medium",
              isUndone ? "text-muted-foreground line-through" : "text-foreground",
            )}
          >
            {title}
          </span>
          {receipt.scope ? (
            <span className="max-w-28 shrink-0 truncate rounded-full bg-secondary/80 px-1.5 py-px text-2xs font-medium text-muted-foreground ring-1 ring-inset ring-border/75">
              {receipt.scope}
            </span>
          ) : null}
          {isUndone ? (
            <span
              data-receipt-undone=""
              className="shrink-0 rounded-full bg-warn-soft px-1.5 py-px text-2xs font-medium text-warn ring-1 ring-inset ring-warn-border"
            >
              {t("chat:tool.receipt.undone")}
            </span>
          ) : null}
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          {receipt.changes.length > 0 ? (
            <Tip label={t("chat:tool.receipt.viewChanges")}>
              <Button
                variant="ghost"
                size="icon-xs"
                data-receipt-diff=""
                aria-label={t("chat:tool.receipt.viewChanges")}
                onClick={() => setDiffOpen(true)}
                className="dm-touch-target rounded-sm text-muted-foreground hover:bg-secondary hover:text-foreground"
              >
                <FileDiff />
              </Button>
            </Tip>
          ) : null}
          {canUndo ? (
            <Tip label={undoLabel}>
              <Button
                variant="ghost"
                size="icon-xs"
                data-receipt-action={isUndone ? "redo" : "undo"}
                aria-label={undoLabel}
                aria-busy={undoAction.pending}
                disabled={undoAction.pending}
                onClick={handleUndo}
                className={cn(
                  "dm-touch-target rounded-sm",
                  isUndone
                    ? "text-primary-text hover:bg-primary-soft"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                {undoAction.pending ? <LoaderCircle className="animate-spin" /> : isUndone ? <Redo2 /> : <Undo2 />}
              </Button>
            </Tip>
          ) : null}
          <Tip label={open ? t("chat:tool.collapse") : t("chat:tool.expand")}>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-expanded={open}
              aria-label={open ? t("chat:tool.collapse") : t("chat:tool.expand")}
              onClick={() => setOpen((v) => !v)}
              className="dm-touch-target rounded-sm text-muted-foreground/70 hover:bg-secondary hover:text-foreground"
            >
              <ChevronRight
                aria-hidden
                className={cn("transition-transform duration-(--dur-1)", open && "rotate-90")}
              />
            </Button>
          </Tip>
        </div>
      </div>

      <Collapse open={open}>
        <div className="pt-1.5 pl-6">
          <RawSection tool={tool} />
        </div>
      </Collapse>

      <ReceiptDiffDialog open={diffOpen} onOpenChange={setDiffOpen} receipt={receipt} state={tool.receipt} />
    </div>
  );
}

/** 一条 MCP 工具调用：按 pickView(tool) 选视图画（receipt / json / markdown） */
export const McpToolRow = memo(function McpToolRow({
  tool,
  sessionId,
  root,
}: {
  tool: ToolItem;
  sessionId: string;
  root: string | undefined;
}) {
  const { t } = useT();
  const view = pickView(tool);
  const [open, setOpen] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const time = useDuration(tool.start, tool.end, !toolSettled(tool));
  const Icon = useMcpIcon(tool, view);

  if (view.kind === "receipt") {
    return <ReceiptRow tool={tool} receipt={view.receipt} sessionId={sessionId} root={root} />;
  }
  if (view.kind === "dispatch") {
    return (
      <DispatchCard
        dispatch={view.dispatch}
        running={!toolSettled(tool)}
        compact={!isProminent(view.dispatch.action)}
        showRaw={showRaw}
        rawToggle={<RawToggleButton active={showRaw} onToggle={() => setShowRaw((v) => !v)} />}
        raw={<RawSection tool={tool} />}
      />
    );
  }

  const title = toolDisplayTitle(tool, view, root, t("chat:tool.untitled"));
  const summary = viewSummary(view);
  const hasEmptyJson =
    view.kind === "json" &&
    view.value === null &&
    tool.result === undefined &&
    tool.call?.result === undefined &&
    tool.call?.view === undefined;

  return (
    <div className="min-w-0" data-mcp-card={view.kind}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="dm-press-row group/row flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-md px-1.5 text-left text-body text-muted-foreground outline-none hover:bg-secondary/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
        <span className="min-w-0 truncate font-medium text-foreground/85 group-hover/row:text-foreground">{title}</span>
        {summary && summary !== title ? (
          <span className="min-w-0 flex-1 truncate text-caption text-muted-foreground">{summary}</span>
        ) : (
          <span className="flex-1" />
        )}
        {time ? <span className="shrink-0 text-caption tabular-nums opacity-70">{time}</span> : null}
        <ToolStatusIcon tool={tool} />
        <ChevronRight
          aria-hidden
          className={cn("size-3.5 shrink-0 opacity-50 transition-transform duration-(--dur-1)", open && "rotate-90")}
        />
      </button>

      <Collapse open={open}>
        <div className="flex flex-col gap-1.5 py-1.5 pl-6">
          {view.kind === "markdown" ? (
            <MarkdownCardBody text={view.text} showRaw={showRaw} onToggleRaw={() => setShowRaw((v) => !v)} />
          ) : view.kind === "json" ? (
            hasEmptyJson ? (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-secondary/30 px-3 py-2 text-caption text-muted-foreground ring-1 ring-border/70">
                <span>{t("chat:tool.empty")}</span>
                <RawToggleButton active={showRaw} onToggle={() => setShowRaw((v) => !v)} />
              </div>
            ) : (
              <JsonTree
                value={view.value}
                extraActions={<RawToggleButton active={showRaw} onToggle={() => setShowRaw((v) => !v)} />}
              />
            )
          ) : null}
          <Collapse open={showRaw}>
            <div className="pt-0.5">
              <RawSection tool={tool} />
            </div>
          </Collapse>
        </div>
      </Collapse>
    </div>
  );
});
