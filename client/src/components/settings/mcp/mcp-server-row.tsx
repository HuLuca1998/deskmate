import {
  AlertCircle,
  Check,
  ChevronRight,
  Copy,
  Globe,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  Search,
  Terminal,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";
import type {
  McpKind,
  McpServerView,
  McpStatus,
  ToolApproval,
  ToolEffect,
} from "../../../../../server/src/contract/mcp.ts";
import { useT } from "../../../i18n/use-t.ts";
import { Collapse } from "../../collapse.tsx";
import { Tip } from "../../tooltip.tsx";
import { approvalMixed, formatMcpError, matchesToolQuery } from "./mcp-helpers.ts";
import { McpSecretsSection } from "./mcp-secrets.tsx";
import { McpToolRow } from "./mcp-tool-row.tsx";

const KIND_ICON: Record<McpKind, typeof Wrench> = {
  tools: Wrench,
  stdio: Terminal,
  http: Globe,
};

const STATUS_DOT: Record<McpStatus, string> = {
  idle: "bg-muted-foreground/45",
  starting: "bg-warn animate-pulse",
  ready: "bg-ok",
  error: "bg-destructive",
};

/** 超过该数量时工具清单启用独立限高滚动，避免单个大服务把整页设置拉得过长 */
const SCROLL_TOOLS_THRESHOLD = 6;
/** 超过该数量时在卡片内露出一枚迷你搜索框，方便在几十个工具里快速定位 */
const FILTER_TOOLS_THRESHOLD = 8;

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

/**
 * 单行 MCP 服务卡片（适配设置对话框宽度）：
 * 折起时两行紧凑展示名称、来源、类型、状态与总开关；
 * 点开后在微色调底板上依次列出错误提示、目标命令/地址、调用前策略、重启/删除、密钥与限高可筛工具列表。
 */
export function McpServerRow(props: McpServerRowProps) {
  const { server, sourceLabel, expanded, highlighted, pending } = props;
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [toolQuery, setToolQuery] = useState("");
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  // 收起卡片时顺手关掉删除确认条与工具筛选词
  useEffect(() => {
    if (!expanded) {
      setConfirmRemove(false);
      setToolQuery("");
    }
  }, [expanded]);

  const KindIcon = KIND_ICON[server.kind];
  const enabledTools = server.tools.filter((tool) => tool.enabled).length;
  const totalTools = server.tools.length;
  const missingSecrets = server.secrets.filter((s) => !s.set).length;
  const mixedApproval = approvalMixed(server);
  const errorInfo = server.error ? formatMcpError(server.error, t) : undefined;
  const isOwner = server.source.kind === "owner";

  const visibleTools = useMemo(
    () => (toolQuery.trim() ? server.tools.filter((tool) => matchesToolQuery(tool, toolQuery)) : server.tools),
    [server.tools, toolQuery],
  );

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
  const clearToolFilterLabel = t("mcp:clearSearch");

  return (
    <article
      data-mcp-server={server.id}
      className={cn(
        "overflow-hidden rounded-xl bg-card shadow-[inset_0_0_0_1px_var(--border)] transition-colors duration-(--dur-2)",
        highlighted && "ring-2 ring-primary/55",
      )}
    >
      {/* 顶行摘要 */}
      <div className="flex items-center gap-2.5 px-3.5 py-2.5 transition-colors duration-(--dur-1) hover:bg-secondary/20">
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expandLabel}
          onClick={props.onToggleExpand}
          className="dm-press-row -m-1.5 flex min-w-0 flex-1 items-center gap-2.5 rounded-lg p-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              "grid size-8 shrink-0 place-items-center rounded-lg shadow-[inset_0_0_0_1px_var(--border)] transition-opacity duration-(--dur-1)",
              server.kind === "tools" ? "bg-primary/12 text-primary" : "bg-secondary/85 text-foreground/85",
              !server.enabled && "opacity-55",
            )}
          >
            <KindIcon className="size-4" aria-hidden />
          </span>
          <span
            className={cn(
              "flex min-w-0 flex-1 flex-col gap-0.5 transition-opacity duration-(--dur-1)",
              !server.enabled && "opacity-60",
            )}
          >
            <span className="flex flex-wrap items-center gap-1.5">
              <b className="truncate text-body font-semibold text-foreground">{server.name}</b>
              <span className="inline-flex max-w-36 items-center truncate rounded-full bg-secondary px-2 py-0.5 text-2xs font-medium text-muted-foreground">
                {sourceLabel}
              </span>
              <span className="rounded-full bg-background/75 px-1.5 py-0.5 text-2xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
                {t(`mcp:kind.${server.kind}`)}
              </span>
              {missingSecrets > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn/14 px-1.5 py-0.5 text-2xs font-medium text-warn">
                  <KeyRound className="size-2.5 shrink-0" aria-hidden />
                  {t("mcp:server.missingSecrets", { count: missingSecrets })}
                </span>
              ) : null}
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
              <i aria-hidden className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[server.status])} />
              <span className={cn("shrink-0 font-medium", server.status === "error" && "text-destructive")}>
                {t(`mcp:status.${server.status}`)}
              </span>
              {server.description || server.target ? (
                <>
                  <span aria-hidden className="text-muted-foreground">
                    ·
                  </span>
                  <span className={cn("truncate", !server.description && "font-mono text-caption")}>
                    {server.description || server.target}
                  </span>
                </>
              ) : null}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <span className="inline-flex rounded-full bg-secondary/75 px-2 py-0.5 font-mono text-2xs text-muted-foreground tabular-nums">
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
      <Collapse open={expanded}>
        <div className="flex flex-col gap-3 border-t border-border/75 bg-secondary/15 px-3.5 pt-3 pb-3.5">
          {errorInfo ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <p
                className={cn(
                  "m-0 max-h-32 min-w-0 flex-1 overflow-y-auto break-words select-text",
                  errorInfo.raw && "font-mono text-caption leading-relaxed whitespace-pre-wrap",
                )}
              >
                {errorInfo.text}
              </p>
            </div>
          ) : null}

          {/* 连接目标 + 整体策略 + 重启 / 删除 */}
          <div className="flex flex-col">
            <div className="flex flex-col gap-2.5 rounded-lg bg-card/85 px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
              {server.target ? (
                <div className="flex flex-col gap-1">
                  <span className="text-caption font-medium text-muted-foreground">
                    {t(server.kind === "http" ? "mcp:server.targetUrl" : "mcp:server.targetCommand")}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <code className="block min-w-0 flex-1 overflow-x-auto rounded-md bg-secondary/50 px-2.5 py-1.5 font-mono text-caption leading-snug whitespace-nowrap text-foreground/90 shadow-[inset_0_0_0_1px_var(--border)] select-text">
                      {server.target}
                    </code>
                    <Tip label={copyLabel}>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="dm-touch-target shrink-0 rounded-sm text-muted-foreground"
                        aria-label={copyLabel}
                        onClick={copyTarget}
                      >
                        {copied ? <Check className="text-ok" /> : <Copy />}
                      </Button>
                    </Tip>
                  </div>
                </div>
              ) : null}

              <div
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2.5",
                  server.target && "border-t border-border/65 pt-2",
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{t("mcp:server.approvalLabel")}</span>
                  <ToggleGroup
                    variant="default"
                    size="sm"
                    spacing={1}
                    aria-label={t("mcp:server.approvalLabel")}
                    value={[server.approval]}
                    onValueChange={(values) => {
                      const next = values.find((v): v is ToolApproval => v === "ask" || v === "auto");
                      if (next && (next !== server.approval || mixedApproval)) props.onUpdateServer({ approval: next });
                    }}
                    className="h-7 gap-0.5 rounded-md bg-secondary/70 p-0.5 ring-1 ring-inset ring-border"
                  >
                    <ToggleGroupItem
                      value="ask"
                      disabled={pending.server}
                      className="dm-touch-target h-6 rounded-sm border-0 bg-transparent px-2.5 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground aria-pressed:bg-primary-soft aria-pressed:text-primary-text aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary-border aria-pressed:hover:bg-primary-hover"
                    >
                      {t("mcp:approval.ask")}
                    </ToggleGroupItem>
                    <ToggleGroupItem
                      value="auto"
                      disabled={pending.server}
                      className="dm-touch-target h-6 rounded-sm border-0 bg-transparent px-2.5 text-xs font-medium text-muted-foreground hover:bg-secondary hover:text-foreground aria-pressed:bg-primary-soft aria-pressed:text-primary-text aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary-border aria-pressed:hover:bg-primary-hover"
                    >
                      {t("mcp:approval.auto")}
                    </ToggleGroupItem>
                  </ToggleGroup>
                  {mixedApproval ? (
                    <small className="text-caption text-muted-foreground">{t("mcp:server.approvalMixed")}</small>
                  ) : null}
                </div>

                <div className="flex items-center gap-1">
                  <Tip label={restartLabel}>
                    <Button
                      variant="secondary"
                      size="icon-xs"
                      aria-label={restartLabel}
                      aria-busy={restarting || undefined}
                      disabled={restarting || pending.restart}
                      onClick={() => void handleRestart()}
                      className="dm-touch-target rounded-sm"
                    >
                      {restarting ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
                    </Button>
                  </Tip>
                  {isOwner ? (
                    <>
                      <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
                      <Tip label={removeLabel}>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          className="dm-touch-target rounded-sm text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                          aria-label={removeLabel}
                          aria-expanded={confirmRemove}
                          onClick={() => setConfirmRemove((v) => !v)}
                        >
                          <Trash2 />
                        </Button>
                      </Tip>
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            <Collapse open={confirmRemove && isOwner}>
              <div className="pt-3">
                <div className="flex items-center gap-2.5 rounded-lg bg-destructive/8 px-3 py-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <b className="text-xs font-semibold text-foreground">
                      {t("mcp:server.removeAsk", { name: server.name })}
                    </b>
                    <small className="text-caption text-muted-foreground">{t("mcp:server.removeNote")}</small>
                  </div>
                  <Tip label={t("mcp:server.removeCancel")}>
                    <Button
                      variant="secondary"
                      size="icon-xs"
                      aria-label={t("mcp:server.removeCancel")}
                      onClick={() => setConfirmRemove(false)}
                      className="dm-touch-target rounded-sm"
                    >
                      <X />
                    </Button>
                  </Tip>
                  <Tip label={t("mcp:server.removeConfirm")}>
                    <Button
                      variant="destructive"
                      size="icon-xs"
                      aria-label={t("mcp:server.removeConfirm")}
                      disabled={pending.remove}
                      onClick={() => void handleRemove()}
                      className="dm-touch-target rounded-sm"
                    >
                      <Trash2 />
                    </Button>
                  </Tip>
                </div>
              </div>
            </Collapse>
          </div>

          <McpSecretsSection secrets={server.secrets} pending={pending.secret} onSave={props.onUpdateSecret} />

          {/* 工具列表：超过 6 项独立限高滚动，超过 8 项自带迷你筛选框 */}
          <section className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2">
                <h4 className="text-caption font-semibold tracking-wider text-muted-foreground">
                  {t("mcp:tools.title")}
                </h4>
                <span className="font-mono text-2xs text-muted-foreground tabular-nums">{toolBadgeText}</span>
              </div>
              {server.tools.length >= FILTER_TOOLS_THRESHOLD ? (
                <div className="relative w-44">
                  <Search className="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={toolQuery}
                    placeholder={t("mcp:tools.filterPlaceholder")}
                    aria-label={t("mcp:tools.filterPlaceholder")}
                    className={cn("h-7 pl-6.5 text-caption select-text md:text-caption", toolQuery && "pr-7")}
                    onChange={(event) => setToolQuery(event.currentTarget.value)}
                  />
                  {toolQuery ? (
                    <Tip label={clearToolFilterLabel}>
                      <button
                        type="button"
                        aria-label={clearToolFilterLabel}
                        onClick={() => setToolQuery("")}
                        className="dm-press-icon dm-touch-target absolute top-1/2 right-0.5 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <X className="size-3.5" />
                      </button>
                    </Tip>
                  ) : null}
                </div>
              ) : null}
            </div>
            {server.tools.length > 0 ? (
              visibleTools.length > 0 ? (
                <div
                  className={cn(
                    "divide-y divide-border/65 rounded-lg bg-card/85 shadow-[inset_0_0_0_1px_var(--border)]",
                    server.tools.length > SCROLL_TOOLS_THRESHOLD ? "max-h-[300px] overflow-y-auto" : "overflow-hidden",
                  )}
                >
                  {visibleTools.map((tool) => (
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
                <p className="m-0 rounded-lg bg-card/60 px-3 py-3.5 text-center text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
                  {t("mcp:tools.noMatch")}
                </p>
              )
            ) : (
              <p className="m-0 rounded-lg bg-card/60 px-3 py-3.5 text-center text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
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
      </Collapse>
    </article>
  );
}
