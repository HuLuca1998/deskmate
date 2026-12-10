import { ArrowRight, ChevronDown, GitBranch, Info, LoaderCircle, TriangleAlert, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { PushAction } from "../../../../server/src/contract/workspace-push.ts";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useWorkspacePushes } from "../../hooks/use-workspace-pushes.ts";
import { i18n } from "../../i18n/index.ts";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { formatPushCount, pickActivePush } from "../../lib/workspace-push.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { Tip } from "../tooltip.tsx";
import { PushCommitList } from "./push-commit-list.tsx";
import { PushFileTree } from "./push-file-tree.tsx";

type MobileTab = "commits" | "files";

/**
 * 宿主推送确认框（product.md 第 99、123 条，docs/adr-025-Git写操作第一批.md §3）：
 * - 参照 GoLand 推送框：左栏是要推的提交，右栏是按目录成树的改动文件；窄屏（手机）整屏并以双页签切换；
 * - 一次只展示队首的一张，答完自动出下一张；
 * - 落后远端（behind > 0）时禁用普通推送并给出明确提示，强制推送放在主按钮右侧下拉里，点选后再走一步确认；
 * - 按钮取消、Esc、点遮罩均发送 "cancel"；提交期间按钮进入忙碌态。
 */
export function WorkspacePushDialog() {
  const { t } = useT();
  const compact = useCompact();
  const { pending, answer } = useWorkspacePushes();
  const { plugins } = usePlugins();
  const [confirmForce, setConfirmForce] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>("commits");
  const [submitting, setSubmitting] = useState<PushAction | undefined>(undefined);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const contentRef = useRef<HTMLDivElement>(null);

  const preview = pickActivePush(pending);
  const requestId = preview?.requestId;

  // 切到下一张确认框或全部收掉时复位局部交互状态
  useEffect(() => {
    setConfirmForce(false);
    setMobileTab("commits");
    setSubmitting(undefined);
    if (requestId) setNowSec(Math.floor(Date.now() / 1000));
  }, [requestId]);

  if (!preview) return null;

  const pluginInfo = plugins.find((p) => p.manifest.id === preview.plugin);
  const nameKey = pluginTextKey.name(preview.plugin);
  const pluginName = i18n.exists(nameKey) ? t(nameKey) : (pluginInfo?.manifest.name ?? preview.plugin);
  const targetLabel = `${preview.remote} : ${preview.remoteBranch}`;
  const isNewBranch = preview.remoteOid === null;
  const isBehind = preview.behind > 0;
  const totalQueue = pending.length;

  const submit = async (action: PushAction) => {
    if (answer.pending) return;
    setSubmitting(action);
    try {
      await answer.run(preview.requestId, action);
    } finally {
      setSubmitting(undefined);
    }
  };

  const closeLabel = t("plugins:workspace.push.close");
  const moreActionsLabel = t("plugins:workspace.push.moreActions");
  const pushTitle = isBehind ? t("plugins:workspace.push.pushDisabledBehind") : t("plugins:workspace.push.push");

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !answer.pending) void submit("cancel");
      }}
    >
      <DialogContent
        ref={contentRef}
        initialFocus={contentRef}
        showCloseButton={false}
        data-workspace-push-dialog={preview.requestId}
        data-compact={compact ? "true" : undefined}
        onKeyDownCapture={(event) => {
          // 在强制推送第二步确认中按 Esc 先退回预览，再按一次才取消整个推送框
          if (event.key === "Escape" && confirmForce && !answer.pending) {
            event.preventDefault();
            event.stopPropagation();
            setConfirmForce(false);
          }
        }}
        className={cn(
          "flex max-w-none flex-col gap-0 overflow-hidden bg-popover p-0 text-popover-foreground shadow-dialog ring-1 ring-border-strong sm:max-w-none",
          compact
            ? "inset-0 top-0 left-0 h-full w-full translate-x-0 translate-y-0 rounded-none pt-[var(--safe-top)] pr-[var(--safe-right)] pb-[var(--safe-bottom)] pl-[var(--safe-left)] ring-0"
            : "h-[min(580px,calc(100%-32px))] w-[min(860px,calc(100%-32px))] rounded-xl",
        )}
      >
        {/* 顶栏：项目标题 + 发起插件标识 + 队列计数 + 关闭按钮 */}
        <header
          className={cn(
            "flex shrink-0 items-center justify-between gap-3 border-b border-border-strong bg-secondary/40",
            compact ? "min-h-13 px-3.5 py-2" : "px-4 py-2.5",
          )}
        >
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary-text ring-1 ring-primary-border">
              <Upload className="size-3.5" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogTitle className="truncate text-body leading-snug font-semibold text-foreground">
                {t("plugins:workspace.push.title", { project: preview.project.name })}
              </DialogTitle>
              <DialogDescription
                data-push-plugin={preview.plugin}
                className="truncate text-caption leading-none text-muted-foreground"
              >
                {t("plugins:workspace.push.requestedBy", { plugin: pluginName })}
              </DialogDescription>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {totalQueue > 1 ? (
              <span
                data-push-queue={`1/${totalQueue}`}
                className="rounded-full bg-secondary px-2 py-0.5 font-mono text-caption text-muted-foreground tabular-nums ring-1 ring-border"
              >
                {t("plugins:workspace.push.queueCount", { current: 1, total: totalQueue })}
              </span>
            ) : null}
            <Tip label={closeLabel} side="bottom">
              <Button
                variant="ghost"
                size="icon-sm"
                data-push-close=""
                className={cn(
                  "dm-touch-target text-muted-foreground hover:text-foreground",
                  compact ? "size-11 rounded-lg" : "size-7",
                )}
                aria-label={closeLabel}
                disabled={answer.pending}
                onClick={() => void submit("cancel")}
              >
                <X className="size-4" />
              </Button>
            </Tip>
          </div>
        </header>

        {/* 分支流向条：本地分支 → 远端 : 远端分支（新分支明确标注） */}
        <div
          data-push-route=""
          className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border-strong bg-secondary/25 px-4 py-2 font-mono text-xs"
        >
          <span className="flex min-w-0 items-center gap-1.5 font-semibold text-foreground">
            <GitBranch className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            <Tip label={preview.branch} side="bottom">
              <span data-push-local-branch="" className="truncate">
                {preview.branch}
              </span>
            </Tip>
          </span>
          <ArrowRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          <Tip label={targetLabel} side="bottom">
            <span data-push-remote-target="" className="min-w-0 truncate font-semibold text-primary-text">
              {targetLabel}
            </span>
          </Tip>
          {isNewBranch ? (
            <span
              data-push-new-branch=""
              className="rounded-full bg-ok-soft px-2 py-0.5 font-sans text-2xs font-medium text-ok ring-1 ring-ok-border"
            >
              {t("plugins:workspace.push.newBranch")}
            </span>
          ) : null}
        </div>

        {/* 落后于远端提示：明确告知会被拒，并指引更新或强制推送 */}
        {isBehind ? (
          <div
            data-push-behind-notice=""
            role="status"
            className="flex shrink-0 items-start gap-2 border-b border-warn-border bg-warn-soft px-4 py-2 text-xs leading-relaxed text-foreground"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <p className="m-0">
              {t("plugins:workspace.push.behindNotice", { count: formatPushCount(preview.behind) })}
            </p>
          </div>
        ) : null}

        {/* 手机档双页签切换条（触控目标 >= 44px） */}
        {compact ? (
          <div
            data-push-mobile-tabs=""
            role="tablist"
            className="grid shrink-0 grid-cols-2 border-b border-border-strong bg-secondary/35"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "commits"}
              data-push-tab="commits"
              onClick={() => setMobileTab("commits")}
              className={cn(
                "dm-press-row relative flex min-h-11 items-center justify-center px-3 text-xs font-medium",
                mobileTab === "commits"
                  ? "bg-background text-foreground shadow-[inset_0_-2px_0_var(--primary)]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("plugins:workspace.push.tabCommits", { count: formatPushCount(preview.aheadTotal) })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileTab === "files"}
              data-push-tab="files"
              onClick={() => setMobileTab("files")}
              className={cn(
                "dm-press-row relative flex min-h-11 items-center justify-center px-3 text-xs font-medium",
                mobileTab === "files"
                  ? "bg-surface-tool text-foreground shadow-[inset_0_-2px_0_var(--primary)]"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("plugins:workspace.push.tabFiles", { count: formatPushCount(preview.filesTotal) })}
            </button>
          </div>
        ) : null}

        {/* 主体内容：桌面/中档左右两栏（照 GoLand），手机档按页签单栏展示 */}
        {compact ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {mobileTab === "commits" ? (
              <PushCommitList commits={preview.ahead} total={preview.aheadTotal} nowSec={nowSec} compact />
            ) : (
              <PushFileTree files={preview.files} total={preview.filesTotal} compact resetKey={preview.requestId} />
            )}
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-2 divide-x divide-border-strong overflow-hidden">
            <PushCommitList commits={preview.ahead} total={preview.aheadTotal} nowSec={nowSec} compact={false} />
            <PushFileTree
              files={preview.files}
              total={preview.filesTotal}
              compact={false}
              resetKey={preview.requestId}
            />
          </div>
        )}

        {/* 底栏：强制推送第二步确认，或常规「钩子说明 + 取消 + 推送/下拉」 */}
        {confirmForce ? (
          <footer
            data-push-force-confirm=""
            className="flex shrink-0 animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-3 border-t border-destructive-border bg-destructive-soft px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-2 text-xs leading-relaxed text-foreground">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              <p className="m-0">
                {isBehind
                  ? t("plugins:workspace.push.forceConfirmBehind", {
                      target: targetLabel,
                      count: formatPushCount(preview.behind),
                    })
                  : t("plugins:workspace.push.forceConfirmSafe", { target: targetLabel })}
              </p>
            </div>
            <div className={cn("flex shrink-0 items-center gap-2", compact && "grid grid-cols-2")}>
              <Button
                variant="secondary"
                data-push-force-back=""
                className={cn(compact && "min-h-11")}
                disabled={answer.pending}
                onClick={() => setConfirmForce(false)}
              >
                {t("plugins:workspace.push.forceConfirmBack")}
              </Button>
              <Button
                variant="destructive"
                data-push-force-submit=""
                className={cn("border border-destructive-border font-semibold", compact && "min-h-11")}
                disabled={answer.pending}
                onClick={() => void submit("force")}
              >
                {submitting === "force" ? (
                  <>
                    <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                    {t("plugins:workspace.push.forcePushing")}
                  </>
                ) : (
                  t("plugins:workspace.push.forceConfirmSubmit")
                )}
              </Button>
            </div>
          </footer>
        ) : (
          <footer className="flex shrink-0 flex-col gap-2.5 border-t border-border-strong bg-secondary/35 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div data-push-no-hooks="" className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
              <Info className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{t("plugins:workspace.push.noHooksHint")}</span>
            </div>

            <div className={cn("flex shrink-0 items-center gap-2", compact && "w-full justify-end")}>
              <Button
                variant="secondary"
                data-push-cancel=""
                className={cn(compact ? "min-h-11 flex-1" : "px-3.5")}
                disabled={answer.pending}
                onClick={() => void submit("cancel")}
              >
                {submitting === "cancel" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : null}
                {t("plugins:workspace.push.cancel")}
              </Button>

              {/* 照 GoLand 的主按钮 + 右侧下拉（强制推送） */}
              <div className={cn("inline-flex items-stretch", compact && "flex-1")}>
                <Tip label={isBehind ? pushTitle : undefined}>
                  <Button
                    data-push-submit=""
                    aria-label={pushTitle}
                    disabled={answer.pending || isBehind}
                    onClick={() => void submit("push")}
                    className={cn(
                      "rounded-r-none border-r border-primary-foreground/20",
                      compact ? "min-h-11 flex-1 px-4" : "px-4",
                    )}
                  >
                    {submitting === "push" ? (
                      <>
                        <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
                        {t("plugins:workspace.push.pushing")}
                      </>
                    ) : (
                      t("plugins:workspace.push.push")
                    )}
                  </Button>
                </Tip>
                <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
                  <Tip label={moreActionsLabel} disabled={moreOpen}>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          data-push-more-trigger=""
                          aria-label={moreActionsLabel}
                          disabled={answer.pending}
                          className={cn("rounded-l-none px-0", compact ? "min-h-11 min-w-11" : "w-8")}
                        />
                      }
                    >
                      <ChevronDown className="size-4" aria-hidden />
                    </DropdownMenuTrigger>
                  </Tip>
                  <DropdownMenuContent align="end" side="top" sideOffset={6} className="z-60 min-w-52">
                    <DropdownMenuItem
                      variant="destructive"
                      data-push-force-option=""
                      className={cn("flex-col items-start gap-0.5 py-2", compact && "min-h-11 justify-center")}
                      onClick={() => setConfirmForce(true)}
                    >
                      <span className="flex items-center gap-1.5 text-xs font-semibold">
                        <TriangleAlert className="size-3.5" aria-hidden />
                        {t("plugins:workspace.push.forcePush")}
                      </span>
                      <span className="pl-5 text-caption text-muted-foreground">
                        {t("plugins:workspace.push.forcePushHint")}
                      </span>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </footer>
        )}
      </DialogContent>
    </Dialog>
  );
}
