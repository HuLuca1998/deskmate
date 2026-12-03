import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  Globe,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type {
  McpKind,
  McpServerView,
  McpStatus,
  ToolApproval,
  ToolEffect,
} from "../../../../server/src/contract/mcp.ts";
import { useT } from "../../i18n/use-t.ts";
import { approvalMixed, formatMcpError } from "./mcp-helpers.ts";
import { McpSecretsSection } from "./mcp-secrets.tsx";
import { McpToolRow } from "./mcp-tool-row.tsx";

const KIND_ICON: Record<McpKind, typeof Wrench> = {
  tools: Wrench,
  stdio: Terminal,
  http: Globe,
};

const STATUS_DOT: Record<McpStatus, string> = {
  idle: "bg-muted-foreground/45",
  starting: "bg-warn animate-pulse motion-reduce:animate-none",
  ready: "bg-ok",
  error: "bg-destructive",
};

interface McpServerRowProps {
  server: McpServerView;
  sourceLabel: string;
  expanded: boolean;
  highlighted: boolean;
  pending: {
    server: boolean;
    tool: boolean;
    secret: boolean;
    restart: boolean;
    remove: boolean;
  };
  onToggleExpand(): void;
  onUpdateServer(patch: { enabled?: boolean; approval?: ToolApproval }): void;
  onUpdateTool(tool: string, patch: { enabled?: boolean; approval?: ToolApproval; effect?: ToolEffect }): void;
  onUpdateSecret(name: string, value: string): Promise<boolean>;
  onRestart(): Promise<boolean>;
  onRemove(): Promise<boolean>;
}

/** 单行 MCP 服务卡片：折起看摘要与总开关，点开展开目标地址、密钥、整体策略、重启/删除与工具清单 */
export function McpServerRow(props: McpServerRowProps) {
  const { server, sourceLabel, expanded, highlighted, pending } = props;
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  // 收起卡片时顺手关掉删除确认条
  useEffect(() => {
    if (!expanded) setConfirmRemove(false);
  }, [expanded]);

  const KindIcon = KIND_ICON[server.kind];
  const enabledTools = server.tools.filter((tool) => tool.enabled).length;
  const totalTools = server.tools.length;
  const missingSecrets = server.secrets.filter((s) => !s.set).length;
  const mixedApproval = approvalMixed(server);
  const errorInfo = server.error ? formatMcpError(server.error, t) : undefined;
  const isOwner = server.source.kind === "owner";

  const copyTarget = () => {
    if (!server.target) return;
    void navigator.clipboard.writeText(server.target).then(() => {
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1600);
    });
  };

  const handleRestart = async () => {
    if (restarting || pending.restart) return;
    setRestarting(true);
    try {
      const ok = await props.onRestart();
      if (ok) toast.success(t("mcp:server.restarted", { name: server.name }));
    } finally {
      setRestarting(false);
    }
  };

  const handleRemove = async () => {
    const ok = await props.onRemove();
    if (ok) toast.success(t("mcp:server.removed", { name: server.name }));
  };

  const toolBadgeText =
    totalTools > 0 && enabledTools < totalTools
      ? t("mcp:server.toolCountPartial", { enabled: enabledTools, total: totalTools })
      : t("mcp:server.toolCount", { count: totalTools });

  const expandLabel = t(expanded ? "mcp:server.collapse" : "mcp:server.expand", { name: server.name });
  const restartLabel = t("mcp:server.restart", { name: server.name });
  const removeLabel = t("mcp:server.remove", { name: server.name });
  const copyLabel = t(copied ? "mcp:server.copied" : "mcp:server.copyTarget");

  return (
    <article
      data-mcp-server={server.id}
      className={cn(
        "overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--border)] transition-colors duration-(--dur-2)",
        highlighted && "ring-2 ring-primary/55",
      )}
    >
      {/* 顶行摘要 */}
      <div className="flex items-center gap-3 px-4 py-3.5">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expandLabel}
          onClick={props.onToggleExpand}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform duration-(--dur-2) ease-out-soft",
              expanded && "rotate-90",
            )}
          />
          <span
            className={cn(
              "grid size-9 shrink-0 place-items-center rounded-lg shadow-[inset_0_0_0_1px_var(--border)] transition-opacity duration-(--dur-1)",
              server.kind === "tools" ? "bg-primary/12 text-primary" : "bg-secondary/85 text-foreground/85",
              !server.enabled && "opacity-55",
            )}
          >
            <KindIcon className="size-4" aria-hidden />
          </span>
          <span
            className={cn(
              "flex min-w-0 flex-1 flex-col gap-1 transition-opacity duration-(--dur-1)",
              !server.enabled && "opacity-60",
            )}
          >
            <span className="flex flex-wrap items-center gap-1.5">
              <b className="truncate text-[13.5px] font-semibold text-foreground">{server.name}</b>
              <span className="inline-flex max-w-40 items-center truncate rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {sourceLabel}
              </span>
              <span className="rounded-full bg-background/75 px-2 py-0.5 text-[11px] text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
                {t(`mcp:kind.${server.kind}`)}
              </span>
              {missingSecrets > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn/14 px-2 py-0.5 text-[11px] font-medium text-warn">
                  <KeyRound className="size-3 shrink-0" aria-hidden />
                  {t("mcp:server.missingSecrets", { count: missingSecrets })}
                </span>
              ) : null}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <i aria-hidden className={cn("size-2 shrink-0 rounded-full", STATUS_DOT[server.status])} />
              <span className={cn("shrink-0 font-medium", server.status === "error" && "text-destructive")}>
                {t(`mcp:status.${server.status}`)}
              </span>
              {server.description || server.target ? (
                <>
                  <span aria-hidden className="text-muted-foreground/40">
                    ·
                  </span>
                  <span className={cn("truncate", !server.description && "font-mono text-[11.5px]")}>
                    {server.description || server.target}
                  </span>
                </>
              ) : null}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2.5">
          <span className="inline-flex rounded-full bg-secondary/75 px-2 py-0.5 font-mono text-[11px] text-muted-foreground tabular-nums">
            {toolBadgeText}
          </span>
          <Switch
            checked={server.enabled}
            disabled={pending.server}
            aria-label={t(server.enabled ? "mcp:server.toggleOff" : "mcp:server.toggleOn", { name: server.name })}
            onCheckedChange={(enabled) => props.onUpdateServer({ enabled })}
          />
        </div>
      </div>

      {/* 展开详情 */}
      {expanded ? (
        <div className="flex animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] flex-col gap-3.5 border-t border-border/75 px-4 pt-3.5 pb-4 motion-reduce:animate-none">
          {errorInfo ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-lg bg-destructive/10 px-3 py-2.5 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p
                className={cn(
                  "m-0 min-w-0 flex-1 break-words select-text",
                  errorInfo.raw && "font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap",
                )}
              >
                {errorInfo.text}
              </p>
            </div>
          ) : null}

          {/* 连接目标 + 整体策略 + 重启 / 删除 */}
          <div className="flex flex-col gap-2.5 rounded-lg bg-secondary/35 px-3.5 py-3 shadow-[inset_0_0_0_1px_var(--border)]">
            {server.target ? (
              <div className="flex items-start justify-between gap-2.5">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {t(server.kind === "http" ? "mcp:server.targetUrl" : "mcp:server.targetCommand")}
                  </span>
                  <code className="block rounded-md bg-background/75 px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)] select-text">
                    {server.target}
                  </code>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="mt-5 shrink-0"
                  title={copyLabel}
                  aria-label={copyLabel}
                  onClick={copyTarget}
                >
                  {copied ? <Check className="text-ok" /> : <Copy />}
                </Button>
              </div>
            ) : null}

            <div
              className={cn(
                "flex flex-wrap items-center justify-between gap-3",
                server.target && "border-t border-border/65 pt-2.5",
              )}
            >
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-medium text-muted-foreground">{t("mcp:server.approvalLabel")}</span>
                <ToggleGroup
                  variant="outline"
                  size="sm"
                  spacing={0}
                  aria-label={t("mcp:server.approvalLabel")}
                  value={[server.approval]}
                  onValueChange={(values) => {
                    const next = values.find((v): v is ToolApproval => v === "ask" || v === "auto");
                    if (next && (next !== server.approval || mixedApproval)) props.onUpdateServer({ approval: next });
                  }}
                >
                  <ToggleGroupItem
                    value="ask"
                    disabled={pending.server}
                    className="h-7 px-2.5 text-xs aria-pressed:bg-accent aria-pressed:text-foreground"
                  >
                    {t("mcp:approval.ask")}
                  </ToggleGroupItem>
                  <ToggleGroupItem
                    value="auto"
                    disabled={pending.server}
                    className="h-7 px-2.5 text-xs aria-pressed:bg-accent aria-pressed:text-foreground"
                  >
                    {t("mcp:approval.auto")}
                  </ToggleGroupItem>
                </ToggleGroup>
                {mixedApproval ? (
                  <small className="text-[11px] text-muted-foreground">{t("mcp:server.approvalMixed")}</small>
                ) : null}
              </div>

              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="icon-sm"
                  title={restartLabel}
                  aria-label={restartLabel}
                  disabled={restarting || pending.restart}
                  onClick={() => void handleRestart()}
                >
                  {restarting ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <RefreshCw />}
                </Button>
                {isOwner ? (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="text-muted-foreground hover:text-destructive"
                    title={removeLabel}
                    aria-label={removeLabel}
                    aria-expanded={confirmRemove}
                    onClick={() => setConfirmRemove((v) => !v)}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            </div>
          </div>

          {confirmRemove && isOwner ? (
            <div className="flex animate-[dm-pop-in_var(--dur-3)_var(--ease-pop)_backwards] items-center gap-3 rounded-lg bg-destructive/8 px-3.5 py-2.5 motion-reduce:animate-none">
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <b className="text-xs font-semibold text-foreground">
                  {t("mcp:server.removeAsk", { name: server.name })}
                </b>
                <small className="text-xs text-muted-foreground">{t("mcp:server.removeNote")}</small>
              </div>
              <Button
                variant="secondary"
                size="icon-sm"
                title={t("mcp:server.removeCancel")}
                aria-label={t("mcp:server.removeCancel")}
                onClick={() => setConfirmRemove(false)}
              >
                <X />
              </Button>
              <Button
                variant="destructive"
                size="icon-sm"
                title={t("mcp:server.removeConfirm")}
                aria-label={t("mcp:server.removeConfirm")}
                disabled={pending.remove}
                onClick={() => void handleRemove()}
              >
                <Trash2 />
              </Button>
            </div>
          ) : null}

          <McpSecretsSection secrets={server.secrets} pending={pending.secret} onSave={props.onUpdateSecret} />

          {/* 工具列表 */}
          <section className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 px-0.5">
              <h4 className="text-[11px] font-semibold tracking-wider text-muted-foreground">{t("mcp:tools.title")}</h4>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">{toolBadgeText}</span>
            </div>
            {server.tools.length > 0 ? (
              <div className="divide-y divide-border/70 overflow-hidden rounded-lg bg-background/60 shadow-[inset_0_0_0_1px_var(--border)]">
                {server.tools.map((tool) => (
                  <McpToolRow
                    key={tool.name}
                    tool={tool}
                    serverEnabled={server.enabled}
                    pending={pending.tool}
                    onUpdate={(patch) => props.onUpdateTool(tool.name, patch)}
                  />
                ))}
              </div>
            ) : (
              <p className="m-0 rounded-lg bg-secondary/25 px-3.5 py-4 text-center text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
                {t(
                  !server.enabled
                    ? "mcp:tools.emptyDisabled"
                    : server.status === "starting"
                      ? "mcp:tools.emptyStarting"
                      : server.status === "error"
                        ? "mcp:tools.emptyError"
                        : "mcp:tools.emptyIdle",
                )}
              </p>
            )}
          </section>
        </div>
      ) : null}
    </article>
  );
}
