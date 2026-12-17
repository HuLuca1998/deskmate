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
import { Tip } from "../tooltip.tsx";
import { folderDisplayName, normalizePathInput, pathBreadcrumbs, visibleWindow } from "./folder-picker.ts";

/**
 * 网页里添加项目时选文件夹的对话框（product.md 第 117 条）：
 * 浏览器没有系统选文件夹框，由服务端逐层列本机目录；支持进下一层、回上一层、回个人目录、
 * 粘贴路径直达、面包屑跳转、虚拟滚动（最多 1000 项不卡）以及加载/错误/空目录/未列全状态。
 * 确认与取消按 06-ui §5.3 用明确文字按钮。
 */

const ROW_HEIGHT = 36;

interface FolderPickerDialogProps {
  open: boolean;
  pending: boolean;
  existingPaths: ReadonlySet<string>;
  onClose(): void;
  onConfirm(path: string): void;
  /** 标题换一句（对话里加文件夹用，adr-031）；不给是「选择项目文件夹」 */
  title?: string;
}

export function FolderPickerDialog({
  open,
  pending,
  existingPaths,
  onClose,
  onConfirm,
  title,
}: FolderPickerDialogProps) {
  const { t } = useT();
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
  const win = useMemo(
    () => visibleWindow(scrollTop, viewportH, folders.length, ROW_HEIGHT),
    [scrollTop, viewportH, folders.length],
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
        className="flex h-[min(560px,calc(100%-32px))] w-[min(580px,calc(100%-32px))] max-w-none flex-col gap-0 overflow-hidden rounded-xl bg-popover p-0 text-popover-foreground shadow-dialog ring-1 ring-border-strong sm:max-w-none"
      >
        {/* 顶栏：标题、说明与关闭钮 */}
        <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border-strong bg-popover px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-text ring-1 ring-primary-border">
              <FolderPlus className="size-3.5" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogTitle className="truncate text-body leading-snug font-semibold text-foreground">
                {title ?? t("shell:projects.picker.title")}
              </DialogTitle>
              <DialogDescription className="truncate text-caption leading-none text-muted-foreground">
                {t("shell:projects.picker.subtitle")}
              </DialogDescription>
            </div>
          </div>
          <Tip label={closeLabel} side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={closeLabel}
              disabled={pending}
              onClick={onClose}
              className="size-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </Button>
          </Tip>
        </header>

        {/* 导航条 + 路径直达输入框 + 面包屑 */}
        <div className="flex shrink-0 flex-col gap-1.5 border-b border-border bg-surface-tool px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <Tip label={upLabel} side="bottom">
              <Button
                variant="secondary"
                size="icon-sm"
                data-folder-picker-up=""
                aria-label={upLabel}
                disabled={!canGoUp}
                onClick={() => listing?.parent && navigateTo(listing.parent)}
                className="size-7 shrink-0 rounded-md"
              >
                <ArrowUp className="size-4" />
              </Button>
            </Tip>
            <Tip label={homeLabel} side="bottom">
              <Button
                variant="secondary"
                size="icon-sm"
                data-folder-picker-home=""
                aria-label={homeLabel}
                disabled={!canGoHome}
                onClick={() => homePath && navigateTo(homePath)}
                className="size-7 shrink-0 rounded-md"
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
                className="h-7 min-w-0 flex-1 rounded-md bg-background px-2.5 font-mono text-xs select-text"
              />
              <Tip label={goLabel} side="bottom">
                <Button
                  type="submit"
                  variant="secondary"
                  size="icon-sm"
                  data-folder-picker-go=""
                  aria-label={goLabel}
                  disabled={!canGoInput}
                  className="size-7 shrink-0 rounded-md"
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
                        "dm-press min-h-6 truncate rounded-sm px-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
                      size="icon-sm"
                      aria-label={backLabel}
                      onClick={() => navigateTo(lastListing.path)}
                      className="size-8 rounded-md"
                    >
                      <ArrowLeft className="size-4" />
                    </Button>
                  </Tip>
                ) : null}
                {homePath && homePath !== targetPath ? (
                  <Tip label={homeLabel} side="bottom">
                    <Button
                      variant="secondary"
                      size="icon-sm"
                      aria-label={homeLabel}
                      onClick={() => navigateTo(homePath)}
                      className="size-8 rounded-md"
                    >
                      <Home className="size-4" />
                    </Button>
                  </Tip>
                ) : null}
                <Tip label={retryLabel} side="bottom">
                  <Button
                    variant="secondary"
                    size="icon-sm"
                    aria-label={retryLabel}
                    onClick={() => void query.refetch()}
                    className="size-8 rounded-md"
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
                      <li key={folder.path} style={{ height: ROW_HEIGHT }} className="flex items-center">
                        <button
                          type="button"
                          data-folder-picker-row={folder.path}
                          onClick={() => navigateTo(folder.path)}
                          className="dm-press-row group flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-body text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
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
        <footer className="flex shrink-0 flex-row items-center justify-between gap-3 border-t border-border-strong bg-surface-tool px-4 py-3">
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
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="secondary" data-folder-picker-cancel="" disabled={pending} onClick={onClose}>
              {t("shell:projects.cancel")}
            </Button>
            <Button
              variant="default"
              data-folder-picker-confirm=""
              disabled={!canConfirm}
              aria-busy={pending}
              onClick={() => listing && onConfirm(listing.path)}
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
