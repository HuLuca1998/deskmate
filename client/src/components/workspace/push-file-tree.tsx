import {
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  File,
  FileBox,
  FileCode,
  FileCode2,
  FileCog,
  FileImage,
  FileText,
  Folder,
  FolderOpen,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PushFile } from "../../../../server/src/contract/workspace-push.ts";
import { useT } from "../../i18n/use-t.ts";
import {
  buildPushFileTree,
  collectDirPaths,
  computeVirtualSlice,
  extraPushCount,
  flattenPushFileTree,
  formatPushCount,
  type PushFileKind,
  type PushTreeRow,
} from "../../lib/workspace-push.ts";
import { Tip } from "../tooltip.tsx";

/** 超过该可见行数后启用固定行高虚拟滚动，保持超大推送（最多 2000 文件）滚动零掉帧 */
const VIRTUAL_THRESHOLD = 250;

interface PushFileTreeProps {
  files: readonly PushFile[];
  total: number;
  compact: boolean;
  /** 切换确认框时用于重置折叠状态 */
  resetKey: string;
}

function FileTypeIcon({ kind }: { kind: PushFileKind }) {
  switch (kind) {
    case "code":
      return <FileCode2 className="size-3.5 shrink-0 text-info" aria-hidden />;
    case "doc":
      return <FileText className="size-3.5 shrink-0 text-primary-text" aria-hidden />;
    case "config":
      return <FileCog className="size-3.5 shrink-0 text-warn" aria-hidden />;
    case "style":
      return <FileCode className="size-3.5 shrink-0 text-diff-rename" aria-hidden />;
    case "image":
      return <FileImage className="size-3.5 shrink-0 text-ok" aria-hidden />;
    case "binary":
      return <FileBox className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
    default:
      return <File className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />;
  }
}

/**
 * 推送确认框右栏：改动文件目录树（参照 GoLand 推送框）。
 * - 单孩子目录链自动合并成一行，目录旁标注子树真实文件数；
 * - 右上角提供展开全部 / 折叠全部图标按钮（硬规矩 7）；
 * - 每个文件显示类型图标、增删行数（或二进制标签），超出截断上限时末尾写明「另有 N 个」。
 */
export function PushFileTree({ files, total, compact, resetKey }: PushFileTreeProps) {
  const { t } = useT();
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(360);

  const tree = useMemo(() => buildPushFileTree(files), [files]);
  const allDirs = useMemo(() => collectDirPaths(tree), [tree]);
  const rows = useMemo(() => flattenPushFileTree(tree, collapsed), [tree, collapsed]);
  const extra = extraPushCount(total, files.length);
  const totalLabel = formatPushCount(total);

  // 切到下一张推送确认框时清空折叠集合并回到顶部
  useEffect(() => {
    void resetKey;
    setCollapsed(new Set());
    setScrollTop(0);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [resetKey]);

  const useVirtual = rows.length > VIRTUAL_THRESHOLD;
  const rowHeight = compact ? 44 : 28;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !useVirtual) return;
    const sync = () => setViewportH(el.clientHeight || 360);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [useVirtual]);

  const toggleDir = useCallback((dirPath: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(dirPath)) next.delete(dirPath);
      else next.add(dirPath);
      return next;
    });
  }, []);

  const expandAll = useCallback(() => setCollapsed(new Set()), []);
  const collapseAll = useCallback(() => setCollapsed(new Set(allDirs)), [allDirs]);

  const slice = useVirtual
    ? computeVirtualSlice(rows.length, scrollTop, viewportH, rowHeight)
    : { start: 0, end: rows.length, topPad: 0, bottomPad: 0 };
  const visibleRows = rows.slice(slice.start, slice.end);

  const expandLabel = t("plugins:workspace.push.expandAll");
  const collapseLabel = t("plugins:workspace.push.collapseAll");

  const renderRow = (row: PushTreeRow) => {
    const indentPx = 10 + row.depth * 14;
    if (row.node.kind === "dir") {
      const dir = row.node;
      return (
        <button
          key={`d:${dir.path}`}
          type="button"
          data-push-tree-dir={dir.path}
          data-expanded={row.expanded ? "true" : "false"}
          aria-expanded={row.expanded}
          onClick={() => toggleDir(dir.path)}
          style={{ paddingLeft: `${indentPx}px` }}
          className={cn(
            "dm-press-row flex w-full items-center gap-1.5 pr-3 text-left hover:bg-secondary/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            compact ? "min-h-11 py-2" : "h-7",
          )}
        >
          <ChevronRight
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-(--dur-1)",
              row.expanded && "rotate-90",
            )}
          />
          {row.expanded ? (
            <FolderOpen className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <Tip label={dir.path} side="top">
            <span className="min-w-0 truncate text-xs font-medium text-foreground">{dir.name}</span>
          </Tip>
          <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
            {t("plugins:workspace.push.filesCount", { count: formatPushCount(dir.fileCount) })}
          </span>
        </button>
      );
    }

    const file = row.node;
    const origName = file.origPath ? (file.origPath.split("/").at(-1) ?? file.origPath) : undefined;
    return (
      <div
        key={`f:${file.path}`}
        data-push-tree-file={file.path}
        style={{ paddingLeft: `${indentPx + 18}px` }}
        className={cn(
          "flex items-center gap-1.5 pr-3 transition-colors duration-(--dur-1) hover:bg-secondary/45",
          compact ? "min-h-10 py-1.5" : "h-7",
        )}
      >
        <FileTypeIcon kind={file.fileKind} />
        <Tip label={file.origPath ? `${file.path} ← ${file.origPath}` : file.path} side="top">
          <span className="min-w-0 flex-1 truncate text-xs text-foreground">
            {file.name}
            {origName ? <span className="ml-1.5 text-caption text-diff-rename">← {origName}</span> : null}
          </span>
        </Tip>
        <span className="ml-2 flex shrink-0 items-center gap-1.5 font-mono text-caption tabular-nums">
          {file.binary ? (
            <span
              data-push-file-binary=""
              className="rounded bg-secondary px-1.5 py-0.5 font-sans text-2xs text-muted-foreground"
            >
              {t("plugins:workspace.push.binary")}
            </span>
          ) : (
            <>
              {file.added !== null && file.added > 0 ? <span className="text-diff-add">+{file.added}</span> : null}
              {file.deleted !== null && file.deleted > 0 ? (
                <span className="text-diff-del">-{file.deleted}</span>
              ) : null}
              {file.added === 0 && file.deleted === 0 ? <span className="text-muted-foreground">0</span> : null}
            </>
          )}
        </span>
      </div>
    );
  };

  return (
    <section
      data-push-files-pane=""
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-tool"
      aria-label={t("plugins:workspace.push.filesTitle")}
    >
      <div
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 border-b border-border px-3",
          compact ? "min-h-11 py-1" : "h-9",
        )}
      >
        <span
          data-push-file-count={String(total)}
          className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground"
        >
          <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="truncate tabular-nums">{t("plugins:workspace.push.filesCount", { count: totalLabel })}</span>
        </span>
        {allDirs.length > 0 ? (
          <div className="flex shrink-0 items-center gap-0.5">
            <Tip label={expandLabel}>
              <Button
                variant="ghost"
                size="icon-sm"
                data-push-expand-all=""
                className={cn(
                  "dm-touch-target text-muted-foreground hover:text-foreground",
                  compact ? "size-11 rounded-lg" : "size-7",
                )}
                aria-label={expandLabel}
                disabled={collapsed.size === 0}
                onClick={expandAll}
              >
                <ChevronsUpDown className="size-4" />
              </Button>
            </Tip>
            <Tip label={collapseLabel}>
              <Button
                variant="ghost"
                size="icon-sm"
                data-push-collapse-all=""
                className={cn(
                  "dm-touch-target text-muted-foreground hover:text-foreground",
                  compact ? "size-11 rounded-lg" : "size-7",
                )}
                aria-label={collapseLabel}
                disabled={collapsed.size >= allDirs.length}
                onClick={collapseAll}
              >
                <ChevronsDownUp className="size-4" />
              </Button>
            </Tip>
          </div>
        ) : null}
      </div>

      <div
        ref={scrollRef}
        onScroll={useVirtual ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1"
      >
        {rows.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 py-8 text-xs text-muted-foreground">
            {t("plugins:workspace.push.filesEmpty")}
          </div>
        ) : (
          <div style={{ paddingTop: slice.topPad, paddingBottom: slice.bottomPad }}>
            {visibleRows.map(renderRow)}
            {extra > 0 ? (
              <div
                data-push-files-extra={String(extra)}
                className="px-3.5 py-2.5 text-center text-caption text-muted-foreground"
              >
                {t("plugins:workspace.push.filesExtra", { count: formatPushCount(extra) })}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
