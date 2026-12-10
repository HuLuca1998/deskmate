import {
  Check,
  ChevronLeft,
  ChevronRight,
  FileText,
  Folder,
  FolderLock,
  GitBranch,
  Globe,
  LoaderCircle,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useWorkspaceGrants } from "../../hooks/use-workspace-grants.ts";
import { useWorkspacePushes } from "../../hooks/use-workspace-pushes.ts";
import { i18n } from "../../i18n/index.ts";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { pickActiveRequest, stepRequestId } from "../../lib/workspace-grants.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { Tip } from "../tooltip.tsx";

/**
 * 宿主工作区授权卡（product.md 第 96 条、adr-020 §3、adr-025 §2）：
 * - 收到 workspace.grantRequested 或启动/重连后 listGrants().pending 非空时弹出；
 * - 若当前已有推送确认框在展示，先让位给推送确认框，避免双弹框叠在一起抢焦点，推完或取消后立即露出；
 * - 支持读文件、读 Git 与 Git 写三种能力，如实写出对应后果（读文件可碰 .env/密钥、Git 写可更新分支并发起推送）；
 * - 同意用强调色实心图标按钮，拒绝用次要图标按钮（硬规矩 7、06-ui §5）。
 */
export function WorkspaceGrantDialog() {
  const { t } = useT();
  const compact = useCompact();
  const { pending, answer } = useWorkspaceGrants();
  const { pending: pushPending } = useWorkspacePushes();
  const { plugins } = usePlugins();
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [deciding, setDeciding] = useState<"allow" | "deny" | undefined>(undefined);
  const contentRef = useRef<HTMLDivElement>(null);

  const active = pickActiveRequest(pending, selectedId);
  const request = active?.request;

  // 当前选中的卡被关掉或队列清空时，自动同步选中 id
  useEffect(() => {
    if (!request) {
      setSelectedId(undefined);
      setDeciding(undefined);
      return;
    }
    if (selectedId !== request.requestId) {
      setSelectedId(request.requestId);
    }
  }, [request, selectedId]);

  // 推送确认框打开时不叠第二层弹框，等推送确认框关掉后自动出现
  if (!active || !request || pushPending.length > 0) return null;

  const pluginInfo = plugins.find((p) => p.manifest.id === request.plugin);
  const nameKey = pluginTextKey.name(request.plugin);
  const pluginName = i18n.exists(nameKey) ? t(nameKey) : (pluginInfo?.manifest.name ?? request.plugin);
  const declaredHosts = pluginInfo?.manifest.permissions.hosts ?? [];
  const total = pending.length;
  const hasRead = request.caps.files || request.caps.git;
  const hasGitWrite = request.caps.gitWrite === true;
  const gitWriteOnly = hasGitWrite && !hasRead;

  const titleText = gitWriteOnly
    ? t("plugins:workspace.grant.titleGitWrite", { plugin: pluginName })
    : t("plugins:workspace.grant.title", { plugin: pluginName });
  const subtitleText = gitWriteOnly
    ? t("plugins:workspace.grant.subtitleGitWrite")
    : hasGitWrite
      ? t("plugins:workspace.grant.subtitleMixed")
      : t("plugins:workspace.grant.subtitle");
  const allowLabel = gitWriteOnly
    ? t("plugins:workspace.grant.allowGitWrite", { plugin: pluginName, project: request.project.name })
    : t("plugins:workspace.grant.allow", { plugin: pluginName, project: request.project.name });
  const denyLabel = gitWriteOnly
    ? t("plugins:workspace.grant.denyGitWrite", { plugin: pluginName, project: request.project.name })
    : t("plugins:workspace.grant.deny", { plugin: pluginName, project: request.project.name });

  const decide = async (allow: boolean) => {
    setDeciding(allow ? "allow" : "deny");
    try {
      await answer.run(request.requestId, allow);
    } finally {
      setDeciding(undefined);
    }
  };

  return (
    <Dialog open onOpenChange={() => undefined}>
      <DialogContent
        ref={contentRef}
        initialFocus={contentRef}
        showCloseButton={false}
        data-workspace-grant-dialog={request.requestId}
        className="w-[min(456px,calc(100%-32px))] max-w-none gap-0 overflow-visible bg-transparent p-0 shadow-none ring-0 sm:max-w-[456px]"
      >
        <div className="relative">
          {/* 多张卡排队时底部露出叠卡层，提示背后还有待答请求（只用纯静态层级，无布局动画） */}
          {total > 2 ? (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-5 -bottom-2.5 h-6 rounded-b-xl bg-card/75 ring-1 ring-border/70"
            />
          ) : null}
          {total > 1 ? (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-2.5 -bottom-1.5 h-6 rounded-b-xl bg-card/90 ring-1 ring-border"
            />
          ) : null}

          <div className="relative flex flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-dialog ring-1 ring-border-strong">
            <div className="flex items-center justify-between gap-2 bg-secondary/45 px-4 py-2.5 shadow-[inset_0_-1px_0_var(--border)]">
              <span className="flex items-center gap-2 text-caption font-semibold tracking-wide text-muted-foreground">
                <i aria-hidden className="size-2 shrink-0 animate-breathe rounded-full bg-warn" />
                {t("plugins:workspace.grant.eyebrow")}
              </span>
              {total > 1 ? (
                <div className="flex items-center gap-1" data-workspace-grant-queue={`${active.index + 1}/${total}`}>
                  <Tip label={t("plugins:workspace.grant.prev")}>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className={cn("dm-touch-target", compact ? "size-11 rounded-lg" : "rounded-sm")}
                      aria-label={t("plugins:workspace.grant.prev")}
                      disabled={answer.pending}
                      onClick={() => setSelectedId(stepRequestId(pending, request.requestId, -1))}
                    >
                      <ChevronLeft className="size-3.5" />
                    </Button>
                  </Tip>
                  <span className="px-1 font-mono text-caption text-muted-foreground tabular-nums">
                    {t("plugins:workspace.grant.queueCount", { current: active.index + 1, total })}
                  </span>
                  <Tip label={t("plugins:workspace.grant.next")}>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className={cn("dm-touch-target", compact ? "size-11 rounded-lg" : "rounded-sm")}
                      aria-label={t("plugins:workspace.grant.next")}
                      disabled={answer.pending}
                      onClick={() => setSelectedId(stepRequestId(pending, request.requestId, 1))}
                    >
                      <ChevronRight className="size-3.5" />
                    </Button>
                  </Tip>
                </div>
              ) : null}
            </div>

            <div
              key={request.requestId}
              className="flex animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-3.5 p-5"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-text ring-1 ring-primary-border">
                  {gitWriteOnly ? (
                    <Upload className="size-5" aria-hidden />
                  ) : (
                    <FolderLock className="size-5" aria-hidden />
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <DialogTitle className="text-title leading-snug font-semibold text-foreground">
                    {titleText}
                  </DialogTitle>
                  <DialogDescription className="text-xs leading-snug text-muted-foreground">
                    {subtitleText}
                  </DialogDescription>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-lg bg-secondary/50 px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
                <Folder className="mt-0.5 size-4 shrink-0 text-primary-text" aria-hidden />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <b className="truncate text-body leading-snug font-semibold text-foreground">
                    {request.project.name}
                  </b>
                  <code className="font-mono text-caption leading-relaxed break-all text-muted-foreground select-text">
                    {request.project.path}
                  </code>
                </div>
              </div>

              <div className="flex flex-col gap-2">
                <span className="text-xs text-muted-foreground">{t("plugins:workspace.grant.capsLabel")}</span>
                <div className="flex flex-col gap-1.5">
                  {hasRead ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {request.caps.files ? (
                        <span
                          data-workspace-cap="files"
                          className="inline-flex items-center gap-1.5 rounded-full bg-secondary/75 px-2.5 py-1 text-caption font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                        >
                          <FileText className="size-3 text-primary-text" aria-hidden />
                          {t("plugins:workspace.capFiles")}
                        </span>
                      ) : null}
                      {request.caps.git ? (
                        <span
                          data-workspace-cap="git"
                          className="inline-flex items-center gap-1.5 rounded-full bg-secondary/75 px-2.5 py-1 text-caption font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                        >
                          <GitBranch className="size-3 text-primary-text" aria-hidden />
                          {t("plugins:workspace.capGit")}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                  {hasGitWrite ? (
                    <div
                      data-workspace-cap="gitWrite"
                      className="flex items-center gap-2 rounded-lg bg-secondary/70 px-3 py-2 text-xs font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                    >
                      <Upload className="size-3.5 shrink-0 text-warn" aria-hidden />
                      <span>{t("plugins:workspace.capGitWrite")}</span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div
                data-workspace-risk-note=""
                className="flex flex-col gap-1.5 rounded-lg bg-warn-soft px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--warn-border)]"
              >
                {hasRead ? (
                  <div className="flex items-start gap-2">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
                    <p className="m-0 text-xs leading-relaxed text-foreground">{t("plugins:workspace.riskNote")}</p>
                  </div>
                ) : null}
                {hasGitWrite ? (
                  <div data-workspace-git-write-note="" className="flex items-start gap-2">
                    <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
                    <p className="m-0 text-xs leading-relaxed text-foreground">
                      {t("plugins:workspace.gitWriteRiskNote")}
                    </p>
                  </div>
                ) : null}
                <div className="flex items-start gap-1.5 pl-6 text-caption leading-snug text-muted-foreground">
                  <Globe className="mt-0.5 size-3 shrink-0 opacity-75" aria-hidden />
                  {declaredHosts.length > 0 ? (
                    <span className="font-mono break-all">
                      {t("plugins:workspace.declaredHosts", { hosts: declaredHosts.join(", ") })}
                    </span>
                  ) : (
                    <span>{t("plugins:workspace.noDeclaredHosts")}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 bg-secondary/35 px-5 py-3 shadow-[inset_0_1px_0_var(--border)]">
              <small className="text-caption leading-snug text-muted-foreground">
                {t("plugins:workspace.grant.footerHint")}
              </small>
              <div className="flex shrink-0 items-center gap-2">
                <Tip label={denyLabel}>
                  <Button
                    variant="secondary"
                    size="icon"
                    data-workspace-grant-deny=""
                    className={cn("dm-touch-target rounded-lg", compact && "size-11")}
                    aria-label={denyLabel}
                    aria-busy={deciding === "deny" || undefined}
                    disabled={answer.pending}
                    onClick={() => void decide(false)}
                  >
                    {deciding === "deny" ? <LoaderCircle className="animate-spin" /> : <X />}
                  </Button>
                </Tip>
                <Tip label={allowLabel}>
                  <Button
                    size="icon"
                    data-workspace-grant-allow=""
                    className={cn("dm-touch-target rounded-lg", compact && "size-11")}
                    aria-label={allowLabel}
                    aria-busy={deciding === "allow" || undefined}
                    disabled={answer.pending}
                    onClick={() => void decide(true)}
                  >
                    {deciding === "allow" ? <LoaderCircle className="animate-spin" /> : <Check />}
                  </Button>
                </Tip>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
