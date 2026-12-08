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
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useWorkspaceGrants } from "../../hooks/use-workspace-grants.ts";
import { i18n } from "../../i18n/index.ts";
import { useT } from "../../i18n/use-t.ts";
import { pickActiveRequest, stepRequestId } from "../../lib/workspace-grants.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";

/**
 * 宿主工作区授权卡（product.md 第 96 条、docs/adr-020-工作区与工作台.md §3）：
 * - 收到 workspace.grantRequested 或启动/重连后 listGrants().pending 非空时弹出；
 * - 多张卡同时在等时按到达顺序单张聚焦展示，顶部提供队列计数与前后切换，底部有叠卡层次；
 * - 必须如实写出「能读到 .env、密钥文件并可发到已声明地址」，同时列出插件声明的地址表；
 * - 同意用强调色实心图标按钮，拒绝用次要图标按钮（硬规矩 7、06-ui §5）。
 */
export function WorkspaceGrantDialog() {
  const { t } = useT();
  const { pending, answer } = useWorkspaceGrants();
  const { plugins } = usePlugins();
  const [selectedId, setSelectedId] = useState<string | undefined>(undefined);
  const [deciding, setDeciding] = useState<"allow" | "deny" | undefined>(undefined);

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

  if (!active || !request) return null;

  const pluginInfo = plugins.find((p) => p.manifest.id === request.plugin);
  const nameKey = pluginTextKey.name(request.plugin);
  const pluginName = i18n.exists(nameKey) ? t(nameKey) : (pluginInfo?.manifest.name ?? request.plugin);
  const declaredHosts = pluginInfo?.manifest.permissions.hosts ?? [];
  const total = pending.length;
  const allowLabel = t("plugins:workspace.grant.allow", { plugin: pluginName, project: request.project.name });
  const denyLabel = t("plugins:workspace.grant.deny", { plugin: pluginName, project: request.project.name });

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

          <div className="relative flex flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-dialog ring-1 ring-border">
            <div className="flex items-center justify-between gap-2 bg-secondary/45 px-4 py-2.5 shadow-[inset_0_-1px_0_var(--border)]">
              <span className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-muted-foreground">
                <i
                  aria-hidden
                  className="size-2 shrink-0 animate-[dm-breathe_2.4s_ease-in-out_infinite] rounded-full bg-warn motion-reduce:animate-none"
                />
                {t("plugins:workspace.grant.eyebrow")}
              </span>
              {total > 1 ? (
                <div className="flex items-center gap-1" data-workspace-grant-queue={`${active.index + 1}/${total}`}>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    title={t("plugins:workspace.grant.prev")}
                    aria-label={t("plugins:workspace.grant.prev")}
                    disabled={answer.pending}
                    onClick={() => setSelectedId(stepRequestId(pending, request.requestId, -1))}
                  >
                    <ChevronLeft className="size-3.5" />
                  </Button>
                  <span className="px-1 font-mono text-[11px] text-muted-foreground tabular-nums">
                    {t("plugins:workspace.grant.queueCount", { current: active.index + 1, total })}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="size-6"
                    title={t("plugins:workspace.grant.next")}
                    aria-label={t("plugins:workspace.grant.next")}
                    disabled={answer.pending}
                    onClick={() => setSelectedId(stepRequestId(pending, request.requestId, 1))}
                  >
                    <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              ) : null}
            </div>

            <div
              key={request.requestId}
              className="flex animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-3.5 p-5 motion-reduce:animate-none"
            >
              <div className="flex items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_22%,transparent)]">
                  <FolderLock className="size-5" aria-hidden />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <DialogTitle className="text-[14.5px] leading-snug font-semibold text-foreground">
                    {t("plugins:workspace.grant.title", { plugin: pluginName })}
                  </DialogTitle>
                  <DialogDescription className="text-xs leading-snug text-muted-foreground">
                    {t("plugins:workspace.grant.subtitle")}
                  </DialogDescription>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-lg bg-secondary/50 px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
                <Folder className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <b className="truncate text-[13px] leading-snug font-semibold text-foreground">
                    {request.project.name}
                  </b>
                  <code className="font-mono text-[11px] leading-relaxed break-all text-muted-foreground select-text">
                    {request.project.path}
                  </code>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="shrink-0 text-xs text-muted-foreground">{t("plugins:workspace.grant.capsLabel")}</span>
                <div className="flex flex-wrap items-center justify-end gap-1.5">
                  {request.caps.files ? (
                    <span
                      data-workspace-cap="files"
                      className="inline-flex items-center gap-1.5 rounded-full bg-secondary/75 px-2.5 py-1 text-[11.5px] font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                    >
                      <FileText className="size-3 text-primary" aria-hidden />
                      {t("plugins:workspace.capFiles")}
                    </span>
                  ) : null}
                  {request.caps.git ? (
                    <span
                      data-workspace-cap="git"
                      className="inline-flex items-center gap-1.5 rounded-full bg-secondary/75 px-2.5 py-1 text-[11.5px] font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]"
                    >
                      <GitBranch className="size-3 text-primary" aria-hidden />
                      {t("plugins:workspace.capGit")}
                    </span>
                  ) : null}
                </div>
              </div>

              <div
                data-workspace-risk-note=""
                className="flex flex-col gap-1.5 rounded-lg bg-warn/10 px-3 py-2.5 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--warn)_34%,transparent)]"
              >
                <div className="flex items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
                  <p className="m-0 text-xs leading-relaxed text-foreground">{t("plugins:workspace.riskNote")}</p>
                </div>
                <div className="flex items-start gap-1.5 pl-6 text-[11px] leading-snug text-muted-foreground">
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
              <small className="text-[11px] leading-snug text-muted-foreground">
                {t("plugins:workspace.grant.footerHint")}
              </small>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="secondary"
                  size="icon"
                  data-workspace-grant-deny=""
                  title={denyLabel}
                  aria-label={denyLabel}
                  disabled={answer.pending}
                  onClick={() => void decide(false)}
                >
                  {deciding === "deny" ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <X />}
                </Button>
                <Button
                  size="icon"
                  data-workspace-grant-allow=""
                  title={allowLabel}
                  aria-label={allowLabel}
                  disabled={answer.pending}
                  onClick={() => void decide(true)}
                >
                  {deciding === "allow" ? (
                    <LoaderCircle className="animate-spin motion-reduce:animate-none" />
                  ) : (
                    <Check />
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
