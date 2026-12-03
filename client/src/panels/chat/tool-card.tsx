import {
  ArrowRightLeft,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileSearch,
  FileText,
  Globe,
  LoaderCircle,
  Pencil,
  Search,
  SlidersHorizontal,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ToolDiff, ToolKind } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import { useElapsed } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { type GroupLabel, splitDuration } from "../../lib/chat-feed.ts";

export type ToolItem = Extract<ChatItem, { kind: "tool" }>;

const LONG_OUTPUT_LINES = 8;
const LONG_OUTPUT_CHARS = 520;

export function toolIconOf(kind: ToolKind) {
  switch (kind) {
    case "execute":
      return Terminal;
    case "read":
      return FileText;
    case "edit":
      return Pencil;
    case "delete":
      return Trash2;
    case "move":
      return ArrowRightLeft;
    case "search":
      return Search;
    case "fetch":
      return Globe;
    case "think":
      return Brain;
    case "switch_mode":
      return SlidersHorizontal;
    default:
      return Wrench;
  }
}

function StatusGlyph({ status }: { status: ToolItem["status"] }) {
  if (status === "completed") return <Check className="size-3.5 shrink-0 text-ok" aria-hidden />;
  if (status === "failed") return <X className="size-3.5 shrink-0 text-destructive" aria-hidden />;
  return (
    <LoaderCircle
      className="size-3.5 shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
      aria-hidden
    />
  );
}

function DiffBlock({ diff }: { diff: ToolDiff }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const isNew = diff.old === null;

  return (
    <div className="overflow-hidden rounded-lg bg-background/65 shadow-[inset_0_0_0_1px_var(--border)]">
      <button
        type="button"
        aria-expanded={open}
        aria-label={t(open ? "chat:tool.collapseDiff" : "chat:tool.expandDiff")}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs transition-colors duration-(--dur-1) outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)",
            open && "rotate-90",
          )}
        />
        <FileCode2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground select-text">{diff.path}</span>
        <span
          className={cn(
            "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
            isNew ? "bg-ok/14 text-ok" : "bg-secondary text-muted-foreground",
          )}
        >
          {t(isNew ? "chat:tool.newFile" : "chat:tool.editedFile")}
        </span>
      </button>

      {open ? (
        <div className="border-t border-border/70">
          {!isNew ? (
            <div className="flex items-center gap-1 border-b border-border/55 bg-secondary/35 px-2.5 py-1 text-[11px]">
              <button
                type="button"
                onClick={() => setShowOld(false)}
                className={cn(
                  "rounded px-2 py-0.5 font-medium transition-colors",
                  !showOld
                    ? "bg-background text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                    : "text-muted-foreground",
                )}
              >
                {t("chat:tool.updatedContent")}
              </button>
              <button
                type="button"
                onClick={() => setShowOld(true)}
                className={cn(
                  "rounded px-2 py-0.5 font-medium transition-colors",
                  showOld
                    ? "bg-background text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                    : "text-muted-foreground",
                )}
              >
                {t("chat:tool.previousContent")}
              </button>
            </div>
          ) : null}
          <pre className="m-0 max-h-64 overflow-auto px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-foreground/90 select-text">
            <code>{showOld && diff.old !== null ? diff.old : diff.new}</code>
          </pre>
        </div>
      ) : null}
    </div>
  );
}

/** 单个工具调用卡片：执行命令带命令行/输出/复制/退出码，改文件可展开看内容，路径可选中 */
export const ToolCard = memo(function ToolCard({ item, embedded = false }: { item: ToolItem; embedded?: boolean }) {
  const { t } = useT();
  const elapsedMs = useElapsed(item.start, item.end);
  const { minutes, seconds } = splitDuration(elapsedMs);
  const durationText =
    minutes > 0 ? t("chat:duration.minutesSeconds", { minutes, seconds }) : t("chat:duration.seconds", { seconds });

  const isExecute = item.toolKind === "execute";
  const outputLines = item.output ? item.output.split("\n").length : 0;
  const outputLong = outputLines > LONG_OUTPUT_LINES || item.output.length > LONG_OUTPUT_CHARS;

  const [outputExpanded, setOutputExpanded] = useState(!outputLong);
  const [detailsOpen, setDetailsOpen] = useState(isExecute || item.diffs.length > 0 || item.status === "failed");
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const Icon = toolIconOf(item.toolKind);
  const title = item.title.trim() || (isExecute && item.input ? item.input : t("chat:tool.noTitle"));
  const badExit = item.exit !== undefined && item.exit !== 0;
  // 改动块已经写了文件名的路径不再重复列
  const extraPaths = item.paths.filter((p) => !item.diffs.some((d) => d.path === p));
  const hasDetails = Boolean(item.input || item.output || item.diffs.length > 0 || item.paths.length > 0);

  const handleCopyCommand = () => {
    const payload = [item.input ? `$ ${item.input}` : "", item.output].filter(Boolean).join("\n");
    if (!payload) return;
    void navigator.clipboard.writeText(payload).then(() => {
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1600);
    });
  };

  const copyLabel = t(copied ? "chat:tool.copied" : "chat:tool.copy");

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl bg-card/75 text-foreground",
        embedded ? "bg-background/60" : "shadow-[inset_0_0_0_1px_var(--border)]",
        (badExit || item.status === "failed") &&
          "shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_38%,var(--border))]",
      )}
    >
      {/* 顶行 */}
      <div className="flex items-center gap-2 px-3 py-2">
        <button
          type="button"
          disabled={!hasDetails}
          aria-expanded={hasDetails ? detailsOpen : undefined}
          onClick={() => hasDetails && setDetailsOpen((v) => !v)}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring",
            !hasDetails && "cursor-default",
          )}
        >
          <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span
            className={cn(
              "min-w-0 flex-1 truncate text-[12.5px] font-medium",
              isExecute && !item.title.trim() && "font-mono text-[12px]",
            )}
          >
            {title}
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          {badExit ? (
            <span className="rounded-md bg-destructive/12 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-destructive tabular-nums">
              {t("chat:tool.exitCode", { code: item.exit })}
            </span>
          ) : null}
          {elapsedMs >= 1000 || item.end === undefined ? (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{durationText}</span>
          ) : null}
          <StatusGlyph status={item.status} />
          {hasDetails ? (
            <button
              type="button"
              aria-label={title}
              aria-expanded={detailsOpen}
              onClick={() => setDetailsOpen((v) => !v)}
              className="grid size-5 place-items-center rounded text-muted-foreground transition-colors hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronRight
                className={cn("size-3.5 transition-transform duration-(--dur-1)", detailsOpen && "rotate-90")}
              />
            </button>
          ) : null}
        </div>
      </div>

      {/* 展开内容 */}
      {hasDetails && detailsOpen ? (
        <div className="flex flex-col gap-2 border-t border-border/65 px-3 py-2.5">
          {/* 命令行或参数 */}
          {item.input ? (
            <div className="flex items-start gap-2 rounded-lg bg-secondary/50 px-2.5 py-1.5 shadow-[inset_0_0_0_1px_var(--border)]">
              <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap break-all text-foreground/95 select-text">
                {isExecute ? `$ ${item.input}` : item.input}
              </code>
              {isExecute ? (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  title={copyLabel}
                  aria-label={copyLabel}
                  onClick={handleCopyCommand}
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                >
                  {copied ? <Check className="text-ok" /> : <Copy />}
                </Button>
              ) : null}
            </div>
          ) : null}

          {/* 输出块（深底等宽、限高可滚动、长输出默认折叠） */}
          {item.output ? (
            <div className="overflow-hidden rounded-lg bg-window/80 shadow-[inset_0_0_0_1px_var(--border)]">
              {outputLong && !outputExpanded ? (
                <button
                  type="button"
                  onClick={() => setOutputExpanded(true)}
                  className="flex w-full items-center justify-between px-3 py-2 text-xs text-muted-foreground transition-colors hover:bg-secondary/40 hover:text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="truncate font-mono text-[11px]">{item.output.split("\n")[0]}</span>
                  <span className="ml-3 shrink-0 font-medium text-primary">
                    {t("chat:tool.showOutput", { lines: outputLines })}
                  </span>
                </button>
              ) : (
                <>
                  <pre className="m-0 max-h-60 overflow-auto px-3 py-2 font-mono text-[11.5px] leading-[1.55] whitespace-pre-wrap break-all text-foreground/90 select-text">
                    <code>{item.output}</code>
                  </pre>
                  {outputLong ? (
                    <div className="flex justify-end border-t border-border/60 bg-secondary/25 px-2.5 py-1">
                      <button
                        type="button"
                        onClick={() => setOutputExpanded(false)}
                        className="text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t("chat:tool.hideOutput")}
                      </button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          ) : null}

          {/* 文件改动 */}
          {item.diffs.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {(() => {
                const seen = new Map<string, number>();
                return item.diffs.map((diff) => {
                  const count = (seen.get(diff.path) ?? 0) + 1;
                  seen.set(diff.path, count);
                  return <DiffBlock key={`${diff.path}-${count}`} diff={diff} />;
                });
              })()}
            </div>
          ) : null}

          {/* 涉及的文件路径（可选中） */}
          {extraPaths.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {extraPaths.map((p) => (
                <span
                  key={p}
                  className="max-w-full truncate rounded-md bg-secondary/70 px-2 py-0.5 font-mono text-[11px] text-muted-foreground select-text"
                >
                  {p}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});

const GROUP_ICON: Record<GroupLabel, typeof Terminal> = {
  commands: Terminal,
  reads: FileSearch,
  tools: Wrench,
};

/** 相邻做完的工具调用收成一行（「已运行 5 个命令 ⌄」），点开列表后每条还可再展成完整卡片 */
export const ToolGroupRow = memo(function ToolGroupRow({
  tools,
  label,
}: {
  tools: readonly ToolItem[];
  label: GroupLabel;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());

  const Icon = GROUP_ICON[label];
  const failedCount = tools.filter(
    (tool) => tool.status === "failed" || (tool.exit !== undefined && tool.exit !== 0),
  ).length;

  const toggleItem = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        aria-expanded={open}
        data-tool-group
        onClick={() => setOpen((v) => !v)}
        className="group inline-flex w-fit items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary/65 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon className="size-3.5 shrink-0 opacity-80" aria-hidden />
        <span>{t(`chat:tool.group.${label}`, { count: tools.length })}</span>
        {failedCount > 0 ? (
          <span className="rounded-full bg-destructive/12 px-1.5 py-0.5 font-mono text-[10px] text-destructive">
            {failedCount}
          </span>
        ) : null}
        <ChevronDown
          aria-hidden
          className={cn("size-3.5 shrink-0 opacity-70 transition-transform duration-(--dur-1)", open && "rotate-180")}
        />
      </button>

      {open ? (
        <div className="divide-y divide-border/60 overflow-hidden rounded-xl bg-card/60 shadow-[inset_0_0_0_1px_var(--border)]">
          {tools.map((tool) => {
            const expanded = expandedIds.has(tool.key);
            const RowIcon = toolIconOf(tool.toolKind);
            const summary = tool.title.trim() || tool.input || t("chat:tool.noTitle");
            const badExit = tool.exit !== undefined && tool.exit !== 0;
            if (expanded) {
              return (
                <div key={tool.key} className="p-2">
                  <div className="mb-1 flex justify-end">
                    <button
                      type="button"
                      onClick={() => toggleItem(tool.key)}
                      className="text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      {t("common:close")}
                    </button>
                  </div>
                  <ToolCard item={tool} embedded />
                </div>
              );
            }
            return (
              <button
                key={tool.key}
                type="button"
                onClick={() => toggleItem(tool.key)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs transition-colors duration-(--dur-1) outline-none hover:bg-secondary/45 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <RowIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-foreground/90",
                    tool.toolKind === "execute" && "font-mono text-[11.5px]",
                  )}
                >
                  {summary}
                </span>
                {badExit ? (
                  <span className="shrink-0 rounded bg-destructive/12 px-1.5 py-0.5 font-mono text-[10px] text-destructive">
                    {t("chat:tool.exitCode", { code: tool.exit })}
                  </span>
                ) : null}
                <StatusGlyph status={tool.status} />
                <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" aria-hidden />
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
});
