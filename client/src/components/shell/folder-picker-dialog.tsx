import {
  AlertCircle,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  CornerDownLeft,
  Folder,
  FolderCheck,
  FolderOpen,
  FolderPlus,
  Home,
  LoaderCircle,
  RotateCw,
  TriangleAlert,
  X,
} from "lucide-react";
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { FolderListing } from "../../../../server/src/contract/chat/folders.ts";
import { useFolderListing } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { ApiError } from "../../lib/http.ts";
import { useCompact } from "../../lib/platform.ts";
import { Tip } from "../tooltip.tsx";
import { folderDisplayName, normalizePathInput, pathBreadcrumbs, visibleWindow } from "./folder-picker.ts";

/**
 * 网页里添加项目时选文件夹的对话框（product.md 第 117 条）：
 * 浏览器没有系统选文件夹框，由服务端逐层列本机目录；支持进下一层、回上一层、回个人目录、
 * 粘贴路径直达、面包屑跳转、虚拟滚动（最多 1000 项不卡）以及加载/错误/空目录/未列全状态。
 * 手机宽度（< 720）铺满整屏并保底 44px 触摸目标；确认与取消按 06-ui §5.3 用明确文字按钮。
 */

interface FolderPickerDialogProps {
  open: boolean;
  pending: boolean;
  existingPaths: ReadonlySet<string>;
  onClose(): void;
  onConfirm(path: string): void;
}

export function FolderPickerDialog({ open, pending, existingPaths, onClose, onConfirm }: FolderPickerDialogProps) {
  const { t } = useT();
  const compact = useCompact();
  const [targetPath, setTargetPath] = useState<string | undefined>(undefined);
  const [pathInput, setPathInput] = useState("");
  const [lastListing, setLastListing] = useState<FolderListing | undefined>(undefined);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportH, setViewportH] = useState(0);
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);

  const crumbRef = useRef<HTMLElement>(null);

  const query = useFolderListing(targetPath, open);
  const listing = query.data;

  // 每次成功取到目录，同步输入框、记住上一份有效目录并把列表滚回顶部、面包屑滚到最右端
  useEffect(() => {
    if (!listing) return;
    setLastListing(listing);
    setPathInput(listing.path);
    setScrollTop(0);
    if (listEl) listEl.scrollTop = 0;
  }, [listing, listEl]);

  useEffect(() => {
    const el = crumbRef.current;
    if (!el || !listing) return;
    el.scrollLeft = el.scrollWidth;
  }, [listing]);

  // 量列表视口高度以计算虚拟渲染窗口
  useEffect(() => {
    if (!listEl) return;
    const sync = () => setViewportH(listEl.clientHeight);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(listEl);
    return () => ro.disconnect();
  }, [listEl]);

  const homePath = listing?.home ?? lastListing?.home;
  // 切换目录读取中保留上一份有效路径的面包屑（置淡防抖动），避免工具栏高度跳变
  const crumbSource = query.isError ? undefined : (listing ?? lastListing);
  const crumbs = useMemo(() => (crumbSource ? pathBreadcrumbs(crumbSource.path) : []), [crumbSource]);
  const folders = listing?.folders ?? [];
  const rowHeight = compact ? 44 : 36;
  const win = useMemo(
    () => visibleWindow(scrollTop, viewportH, folders.length, rowHeight),
    [scrollTop, viewportH, folders.length, rowHeight],
  );
  const visibleFolders = useMemo(() => folders.slice(win.start, win.end), [folders, win.start, win.end]);

  const navigateTo = (next: string) => {
    setTargetPath(next);
    setPathInput(next);
    if (next === targetPath && query.isError) {
      void query.refetch();
    }
  };

  const handlePathSubmit = (e: FormEvent) => {
    e.preventDefault();
    const normalized = normalizePathInput(pathInput, homePath);
    if (!normalized) return;
    navigateTo(normalized);
  };

  const errorMessage = query.error
    ? query.error instanceof ApiError
      ? t(`messages:${query.error.msg}`, query.error.params)
      : t("messages:err.internal")
    : undefined;

  const canGoUp = Boolean(listing?.parent) && !query.isFetching;
  const canGoHome = Boolean(homePath) && (query.isError || listing?.path !== homePath) && !query.isFetching;
  const canGoInput = Boolean(normalizePathInput(pathInput, homePath)) && !query.isFetching;
  const canConfirm = Boolean(listing) && !query.isError && !query.isFetching && !pending;

  const upLabel = t("shell:projects.picker.up");
  const homeLabel = t("shell:projects.picker.home");
  const goLabel = t("shell:projects.picker.go");
  const closeLabel = t("shell:projects.picker.close");
  const backLabel = t("shell:projects.picker.backToLast");
  const retryLabel = t("shell:projects.picker.retry");

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent
        showCloseButton={false}
        data-folder-picker=""
        data-compact={compact ? "true" : undefined}
        className={cn(
          "flex max-w-none flex-col gap-0 overflow-hidden bg-popover p-0 text-popover-foreground shadow-dialog ring-1 ring-border-strong sm:max-w-none",
          compact
            ? "inset-0 top-0 left-0 h-full w-full translate-x-0 translate-y-0 rounded-none pt-[var(--safe-top)] pr-[var(--safe-right)] pb-[var(--safe-bottom)] pl-[var(--safe-left)] ring-0"
            : "h-[min(560px,calc(100%-32px))] w-[min(580px,calc(100%-32px))] rounded-xl",
        )}
      >
        {/* 顶栏：标题、说明与关闭钮 */}
        <header
          className={cn(
            "flex shrink-0 items-center justify-between gap-3 border-b border-border-strong bg-popover",
            compact ? "min-h-13 px-3.5 py-2.5" : "px-4 py-3",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-text ring-1 ring-primary-border">
              <FolderPlus className="size-3.5" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogTitle className="truncate text-body leading-snug font-semibold text-foreground">
                {t("shell:projects.picker.title")}
              </DialogTitle>
              <DialogDescription className="truncate text-caption leading-none text-muted-foreground">
                {t("shell:projects.picker.subtitle")}
              </DialogDescription>
            </div>
          </div>
          <Tip label={closeLabel} side="bottom">
            <Button
              variant="ghost"
              size={compact ? "icon" : "icon-sm"}
              aria-label={closeLabel}
              disabled={pending}
              onClick={onClose}
              className={cn(
                "dm-touch-target shrink-0 text-muted-foreground hover:text-foreground",
                compact ? "size-11 rounded-lg" : "size-7 rounded-md",
              )}
            >
              <X className="size-4" />
            </Button>
          </Tip>
        </header>

        {/* 导航条 + 路径直达输入框 + 面包屑 */}
        <div
          className={cn(
            "flex shrink-0 flex-col gap-1.5 border-b border-border bg-surface-tool",
            compact ? "px-3 py-2.5" : "px-3.5 py-2.5",
          )}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <Tip label={upLabel} side="bottom">
              <Button
                variant="secondary"
                size={compact ? "icon" : "icon-sm"}
                data-folder-picker-up=""
                aria-label={upLabel}
                disabled={!canGoUp}
                onClick={() => listing?.parent && navigateTo(listing.parent)}
                className={cn("dm-touch-target shrink-0", compact ? "size-11 rounded-lg" : "size-7 rounded-md")}
              >
                <ArrowUp className="size-4" />
              </Button>
            </Tip>
            <Tip label={homeLabel} side="bottom">
              <Button
                variant="secondary"
                size={compact ? "icon" : "icon-sm"}
                data-folder-picker-home=""
                aria-label={homeLabel}
                disabled={!canGoHome}
                onClick={() => homePath && navigateTo(homePath)}
                className={cn("dm-touch-target shrink-0", compact ? "size-11 rounded-lg" : "size-7 rounded-md")}
              >
                <Home className="size-4" />
              </Button>
            </Tip>
            <form onSubmit={handlePathSubmit} className="flex min-w-0 flex-1 items-center gap-1.5">
              <Input
                value={pathInput}
                data-folder-picker-input=""
                aria-label={t("shell:projects.picker.pathLabel")}
                placeholder={t("shell:projects.picker.pathPlaceholder")}
                spellCheck={false}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                onChange={(e) => setPathInput(e.currentTarget.value)}
                className={cn(
                  "min-w-0 flex-1 bg-background font-mono text-xs select-text",
                  compact ? "h-11 rounded-lg px-3" : "h-7 rounded-md px-2.5",
                )}
              />
              <Tip label={goLabel} side="bottom">
                <Button
                  type="submit"
                  variant="secondary"
                  size={compact ? "icon" : "icon-sm"}
                  data-folder-picker-go=""
                  aria-label={goLabel}
                  disabled={!canGoInput}
                  className={cn("dm-touch-target shrink-0", compact ? "size-11 rounded-lg" : "size-7 rounded-md")}
                >
                  <CornerDownLeft className="size-4" />
                </Button>
              </Tip>
            </form>
          </div>

          {crumbs.length > 0 ? (
            <nav
              ref={crumbRef}
              aria-label={t("shell:projects.picker.breadcrumbs")}
              data-folder-picker-crumbs=""
              className={cn(
                "flex min-w-0 items-center gap-0.5 overflow-x-auto overscroll-x-contain transition-opacity duration-(--dur-1) [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
                query.isPending && "opacity-60",
              )}
            >
              {crumbs.map((seg, index) => {
                const isLast = index === crumbs.length - 1;
                return (
                  <span key={seg.path} className="flex shrink-0 items-center gap-0.5">
                    {index > 0 ? (
                      <ChevronRight className="size-3 shrink-0 text-muted-foreground/60" aria-hidden />
                    ) : null}
                    <button
                      type="button"
                      disabled={isLast || query.isFetching}
                      aria-current={isLast ? "location" : undefined}
                      onClick={() => navigateTo(seg.path)}
                      className={cn(
                        "dm-press dm-touch-target truncate rounded-sm text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        compact ? "min-h-9 px-2" : "min-h-6 px-1.5",
                        isLast
                          ? "max-w-[260px] font-medium text-foreground"
                          : "max-w-[160px] text-muted-foreground hover:bg-secondary hover:text-foreground",
                      )}
                    >
                      {seg.label}
                    </button>
                  </span>
                );
              })}
            </nav>
          ) : null}
        </div>

        {/* 主体：未列全提示 + 子文件夹虚拟列表 / 加载 / 错误 / 空状态 */}
        <div className="flex min-h-0 flex-1 flex-col bg-background">
          {listing?.truncated ? (
            <div
              data-folder-picker-truncated=""
              className="flex shrink-0 items-center gap-2 border-b border-warn-border bg-warn-soft px-3.5 py-2 text-xs text-warn"
            >
              <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 leading-snug">
                {t("shell:projects.picker.truncated", { count: folders.length })}
              </span>
            </div>
          ) : null}

          {query.isPending ? (
            <div
              data-folder-picker-loading=""
              className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-muted-foreground"
            >
              <LoaderCircle className="size-5 animate-spin" aria-hidden />
              <span className="text-xs">{t("shell:projects.picker.loading")}</span>
            </div>
          ) : query.isError ? (
            <div
              data-folder-picker-error=""
              className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-destructive-soft text-destructive ring-1 ring-destructive-border">
                <AlertCircle className="size-5" aria-hidden />
              </span>
              <div className="flex max-w-sm flex-col gap-1">
                <p className="m-0 text-body font-medium text-foreground">{t("shell:projects.picker.errorTitle")}</p>
                <p className="m-0 break-all text-xs leading-relaxed text-muted-foreground">{errorMessage}</p>
              </div>
              <div className="flex items-center gap-2 pt-1">
                {lastListing && lastListing.path !== targetPath ? (
                  <Tip label={backLabel} side="bottom">
                    <Button
                      variant="secondary"
                      size={compact ? "icon" : "icon-sm"}
                      aria-label={backLabel}
                      onClick={() => navigateTo(lastListing.path)}
                      className={cn("dm-touch-target", compact ? "size-11 rounded-lg" : "size-8 rounded-md")}
                    >
                      <ArrowLeft className="size-4" />
                    </Button>
                  </Tip>
                ) : null}
                {homePath && homePath !== targetPath ? (
                  <Tip label={homeLabel} side="bottom">
                    <Button
                      variant="secondary"
                      size={compact ? "icon" : "icon-sm"}
                      aria-label={homeLabel}
                      onClick={() => navigateTo(homePath)}
                      className={cn("dm-touch-target", compact ? "size-11 rounded-lg" : "size-8 rounded-md")}
                    >
                      <Home className="size-4" />
                    </Button>
                  </Tip>
                ) : null}
                <Tip label={retryLabel} side="bottom">
                  <Button
                    variant="secondary"
                    size={compact ? "icon" : "icon-sm"}
                    aria-label={retryLabel}
                    onClick={() => void query.refetch()}
                    className={cn("dm-touch-target", compact ? "size-11 rounded-lg" : "size-8 rounded-md")}
                  >
                    <RotateCw className="size-4" />
                  </Button>
                </Tip>
              </div>
            </div>
          ) : folders.length === 0 ? (
            <div
              data-folder-picker-empty=""
              className="flex flex-1 flex-col items-center justify-center gap-2.5 p-6 text-center"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-secondary text-muted-foreground ring-1 ring-border">
                <FolderOpen className="size-5" aria-hidden />
              </span>
              <div className="flex max-w-xs flex-col gap-1">
                <p className="m-0 text-body font-medium text-foreground">{t("shell:projects.picker.emptyTitle")}</p>
                <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                  {t("shell:projects.picker.emptyHint")}
                </p>
              </div>
            </div>
          ) : (
            <div
              ref={setListEl}
              data-folder-picker-list=""
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-1.5"
            >
              <div className="relative w-full" style={{ height: win.totalHeight }}>
                <ul
                  aria-label={t("shell:projects.picker.folderList")}
                  className="absolute inset-x-0 top-0 m-0 list-none p-0"
                  style={{ transform: `translateY(${win.offsetY}px)` }}
                >
                  {visibleFolders.map((folder) => {
                    const already = existingPaths.has(folder.path);
                    return (
                      <li key={folder.path} style={{ height: rowHeight }} className="flex items-center">
                        <button
                          type="button"
                          data-folder-picker-row={folder.path}
                          onClick={() => navigateTo(folder.path)}
                          className={cn(
                            "dm-press-row group flex w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-body text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                            compact ? "h-11" : "h-8",
                          )}
                        >
                          <Folder
                            className="size-4 shrink-0 text-muted-foreground transition-colors duration-(--dur-1) group-hover:text-foreground"
                            aria-hidden
                          />
                          <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                          {already ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-primary-soft px-1.5 py-0.5 text-2xs font-medium text-primary-text ring-1 ring-inset ring-primary-border">
                              <Check className="size-2.5" aria-hidden />
                              {t("shell:projects.picker.alreadyAdded")}
                            </span>
                          ) : null}
                          <ChevronRight
                            className="size-3.5 shrink-0 text-muted-foreground/60 transition-[color,transform,translate,scale] duration-(--dur-1) group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:group-hover:translate-x-0"
                            aria-hidden
                          />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* 底栏：当前选中目录预览 + 取消 / 选择此文件夹（决策按钮用明确文字，06-ui §5.3） */}
        <footer
          className={cn(
            "flex shrink-0 border-t border-border-strong bg-surface-tool",
            compact ? "flex-col gap-2.5 px-3.5 py-3" : "flex-row items-center justify-between gap-3 px-4 py-3",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
            <FolderCheck className="size-3.5 shrink-0 text-primary-text" aria-hidden />
            {listing ? (
              <Tip label={listing.path} side="top">
                <span
                  data-folder-picker-current={listing.path}
                  className="min-w-0 flex-1 truncate font-mono text-foreground"
                >
                  {folderDisplayName(listing.path)}
                </span>
              </Tip>
            ) : (
              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">—</span>
            )}
          </div>
          <div className={cn("flex shrink-0 items-center gap-2", compact && "grid w-full grid-cols-2")}>
            <Button
              variant="secondary"
              data-folder-picker-cancel=""
              disabled={pending}
              onClick={onClose}
              className={compact ? "h-11 w-full rounded-lg" : undefined}
            >
              {t("shell:projects.cancel")}
            </Button>
            <Button
              variant="default"
              data-folder-picker-confirm=""
              disabled={!canConfirm}
              aria-busy={pending}
              onClick={() => listing && onConfirm(listing.path)}
              className={compact ? "h-11 w-full rounded-lg" : undefined}
            >
              {pending ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : null}
              {t("shell:projects.picker.useCurrent")}
            </Button>
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
