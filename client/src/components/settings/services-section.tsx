import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Check, ChevronRight, Copy, LoaderCircle, RotateCw, Server, Terminal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ProcessKind, ProcessState } from "../../../../server/src/contract/processes.ts";
import { useMcp, useMcpActions } from "../../hooks/use-mcp.ts";
import { usePluginActions, usePlugins } from "../../hooks/use-plugins.ts";
import { useProcesses } from "../../hooks/use-processes.ts";
import { type Translate, useT } from "../../i18n/use-t.ts";
import { groupProcesses, type ProcessRow } from "../../lib/processes.ts";
import { qk } from "../../lib/query-keys.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { Collapse } from "../collapse.tsx";
import { Tip } from "../tooltip.tsx";
import { SERVICES_TAB, type SettingsSection } from "./sections.ts";
import {
  canRestartProcess,
  type ExitReason,
  formatCpuPercent,
  formatMemoryMb,
  parseExitReason,
  parseProcessKey,
  processRowId,
  resolveProcessName,
  splitDuration,
  summarizeProcesses,
  type UptimeParts,
} from "./services-helpers.ts";

export const SERVICES_SECTION_ID = SERVICES_TAB;

const GROUP_TITLE_KEY: Record<ProcessKind, string> = {
  core: "settings:services.group.core",
  agent: "settings:services.group.agent",
  mcp: "settings:services.group.mcp",
  plugin: "settings:services.group.plugin",
};

const STATE_LABEL_KEY: Record<ProcessState, string> = {
  running: "settings:services.state.running",
  starting: "settings:services.state.starting",
  stopping: "settings:services.state.stopping",
  exited: "settings:services.state.exited",
};

const STATE_DOT: Record<ProcessState, string> = {
  running: "bg-ok",
  starting: "bg-warn",
  stopping: "bg-warn",
  exited: "bg-destructive",
};

const STATE_BADGE: Record<ProcessState, string> = {
  running: "bg-ok-soft text-ok",
  starting: "bg-warn-soft text-warn",
  stopping: "bg-warn-soft text-warn",
  exited: "bg-destructive-soft text-destructive",
};

function renderUptime(parts: UptimeParts | undefined, t: Translate): string | undefined {
  if (!parts) return undefined;
  if (parts.unit === "s") return t("settings:services.uptime.s", { s: parts.s });
  if (parts.unit === "m") return t("settings:services.uptime.m", { m: parts.m, s: parts.s });
  if (parts.unit === "h") return t("settings:services.uptime.h", { h: parts.h, m: parts.m });
  return t("settings:services.uptime.d", { d: parts.d, h: parts.h });
}

function renderExitReason(reason: ExitReason | undefined, t: Translate): string | undefined {
  if (!reason) return undefined;
  if (reason.kind === "clean") return t("settings:services.exit.clean");
  if (reason.kind === "code") return t("settings:services.exit.code", { code: reason.code });
  if (reason.kind === "signal") return t("settings:services.exit.signal", { signal: reason.signal });
  return t("settings:services.exit.raw", { text: reason.text });
}

interface ServiceRowProps {
  row: ProcessRow;
  name: string;
  now: number;
  expanded: boolean;
  restarting: boolean;
  onToggleStderr(): void;
  onRestart(): void;
}

/** 单个进程行：状态、名称、内存 / CPU / 运行时长（等宽防抖）、重启按钮与可展开 stderr */
function ServiceRow({ row, name, now, expanded, restarting, onToggleStderr, onRestart }: ServiceRowProps) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const dash = t("settings:services.dash");
  const mem = formatMemoryMb(row.rssKb);
  const cpu = formatCpuPercent(row.cpuPercent);
  const uptime = renderUptime(splitDuration(row.startedAt, now, row.exitedAt), t);
  const exitReason = row.state === "exited" ? parseExitReason(row.exit) : undefined;
  const exitText = renderExitReason(exitReason, t);
  const cleanExit = exitReason?.kind === "clean";
  const hasStderr = Boolean(row.stderrTail);
  const restartable = canRestartProcess(row);
  const restartLabel = t("settings:services.action.restart", { name });
  const stderrLabel = t(expanded ? "settings:services.action.hideStderr" : "settings:services.action.showStderr", {
    name,
  });
  const copyLabel = t(copied ? "settings:services.action.copiedStderr" : "settings:services.action.copyStderr");

  const dotClass = row.state === "exited" && cleanExit ? "bg-muted-foreground/50" : STATE_DOT[row.state];
  const badgeClass =
    row.state === "exited" && cleanExit ? "bg-secondary text-muted-foreground" : STATE_BADGE[row.state];

  const handleCopy = () => {
    if (!row.stderrTail) return;
    void navigator.clipboard.writeText(row.stderrTail).then(() => {
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div data-service-row={row.key} data-service-state={row.state} className="px-3.5 py-2.5">
      <div className="flex items-center gap-2.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          {/* 第一行：状态圆点 + 名称 + 状态徽标 */}
          <div className="flex min-w-0 items-center gap-2">
            <i aria-hidden className={cn("size-2 shrink-0 rounded-full", dotClass)} />
            <span className="truncate text-body font-medium text-foreground">{name}</span>
            <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-2xs leading-none font-medium", badgeClass)}>
              {t(STATE_LABEL_KEY[row.state])}
            </span>
          </div>

          {/* 第二行：资源与时长指标（等宽数字 + 固定最小宽度，3 秒刷新不跳动；窄屏两列对齐） */}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 pl-4 text-caption text-muted-foreground sm:flex sm:flex-wrap sm:items-center">
            <span className="inline-flex items-baseline gap-1.5">
              <span>{t("settings:services.metric.mem")}</span>
              <span className="min-w-[4.5rem] font-mono text-foreground/90 tabular-nums">{mem ?? dash}</span>
            </span>
            <span className="inline-flex items-baseline gap-1.5">
              <span>{t("settings:services.metric.cpu")}</span>
              <span className="min-w-[3.2rem] font-mono text-foreground/90 tabular-nums">{cpu ?? dash}</span>
            </span>
            <span className="inline-flex items-baseline gap-1.5">
              <span>{t("settings:services.metric.uptime")}</span>
              <span className="min-w-[4.8rem] font-mono text-foreground/90 tabular-nums">{uptime ?? dash}</span>
            </span>
            {row.pid !== undefined ? (
              <span className="font-mono text-muted-foreground/85 tabular-nums">
                {t("settings:services.metric.pid", { pid: row.pid })}
              </span>
            ) : null}
          </div>

          {/* 退出原因（仅退了的进程显示） */}
          {exitText ? (
            <p
              className={cn(
                "m-0 pl-4 text-caption leading-snug break-words",
                cleanExit ? "text-muted-foreground" : "text-destructive",
              )}
            >
              {exitText}
            </p>
          ) : null}
        </div>

        {/* 右侧动作区：stderr 展开 + 插件/MCP 重启（纯图标 + Tip + aria-label） */}
        {hasStderr || restartable ? (
          <div className="flex shrink-0 items-center gap-1">
            {hasStderr ? (
              <Tip label={stderrLabel}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  data-service-stderr-toggle={row.key}
                  aria-label={stderrLabel}
                  aria-expanded={expanded}
                  onClick={onToggleStderr}
                  className={cn(
                    "dm-touch-target rounded-md",
                    expanded && "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border",
                  )}
                >
                  <Terminal />
                </Button>
              </Tip>
            ) : null}
            {restartable ? (
              <Tip label={restartLabel}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  data-service-restart={row.key}
                  aria-label={restartLabel}
                  aria-busy={restarting || undefined}
                  disabled={restarting || row.state === "stopping"}
                  onClick={onRestart}
                  className="dm-touch-target rounded-md"
                >
                  {restarting ? <LoaderCircle className="animate-spin" /> : <RotateCw />}
                </Button>
              </Tip>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 可展开的最近 stderr 日志（公共 Collapse 容器，padding 放在内层避免 0px 态露缝） */}
      {hasStderr ? (
        <Collapse open={expanded}>
          <div className="pt-2.5 pl-4" data-service-stderr={row.key}>
            <div className="overflow-hidden rounded-lg bg-background/80 shadow-[inset_0_0_0_1px_var(--border)]">
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 shadow-[inset_0_-1px_0_var(--border)]">
                <span className="inline-flex items-center gap-1.5 text-caption font-medium text-muted-foreground">
                  <ChevronRight className="size-3 rotate-90 opacity-70" aria-hidden />
                  {t("settings:services.stderrTitle")}
                </span>
                <Tip label={copyLabel}>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={copyLabel}
                    onClick={handleCopy}
                    className="dm-touch-target rounded-sm"
                  >
                    {copied ? <Check className="text-ok" /> : <Copy />}
                  </Button>
                </Tip>
              </div>
              <pre className="m-0 max-h-48 overflow-auto p-2.5 font-mono text-caption leading-relaxed break-all whitespace-pre-wrap text-foreground/90 select-text">
                {row.stderrTail}
              </pre>
            </div>
          </div>
        </Collapse>
      ) : null}
    </div>
  );
}

/**
 * 设置里的「服务」页（adr-030 §9）：
 * 只在点进本页时挂载并 3 秒轮询 useProcesses()，关闭页面自动停询。
 * 按 本体 / Agent / MCP / 插件 分组展示进程状态、内存、CPU、运行时长、退出原因与 stderr，
 * 插件与 MCP 支持一键重启。
 */
function ServicesManager() {
  const { t } = useT();
  const queryClient = useQueryClient();
  const { rows, error } = useProcesses();
  const { plugins } = usePlugins();
  const { view: mcpView } = useMcp();
  const pluginActions = usePluginActions();
  const mcpActions = useMcpActions();

  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [restartingKeys, setRestartingKeys] = useState<ReadonlySet<string>>(() => new Set());

  const pluginIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);
  const mcpNames = useMemo(() => new Map((mcpView?.servers ?? []).map((s) => [s.id, s.name])), [mcpView?.servers]);

  const nameLookup = useMemo(
    () => ({
      coreLabel: t("settings:services.coreName"),
      pluginName: (id: string) => (pluginIds.has(id) ? t(pluginTextKey.name(id)) : undefined),
      mcpName: (id: string) => mcpNames.get(id),
    }),
    [mcpNames, pluginIds, t],
  );

  const groups = useMemo(() => (rows ? groupProcesses(rows) : []), [rows]);
  const summary = useMemo(() => (rows ? summarizeProcesses(rows) : undefined), [rows]);
  const now = Date.now();

  const toggleStderr = useCallback((rowId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rowId)) next.delete(rowId);
      else next.add(rowId);
      return next;
    });
  }, []);

  const handleRestart = useCallback(
    async (row: ProcessRow, name: string) => {
      const targetId = parseProcessKey(row.key, row.kind).targetId;
      if (!targetId) return;
      setRestartingKeys((prev) => new Set(prev).add(row.key));
      try {
        const res =
          row.kind === "plugin"
            ? await pluginActions.restart.run(targetId)
            : row.kind === "mcp"
              ? await mcpActions.restart.run(targetId)
              : undefined;
        if (res !== undefined) {
          toast.success(t("settings:services.action.restarted", { name }));
          void queryClient.invalidateQueries({ queryKey: qk.appProcesses });
        }
      } finally {
        setRestartingKeys((prev) => {
          const next = new Set(prev);
          next.delete(row.key);
          return next;
        });
      }
    },
    [mcpActions.restart, pluginActions.restart, queryClient, t],
  );

  const totalMem = summary?.totalRssKb !== undefined ? formatMemoryMb(summary.totalRssKb) : undefined;

  return (
    <div className="flex flex-col gap-4" data-services-view="">
      {/* 顶部紧凑总览条 */}
      {summary ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-secondary/35 px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground tabular-nums">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <i
                aria-hidden
                className={cn("size-1.5 rounded-full", summary.active > 0 ? "bg-ok" : "bg-muted-foreground/45")}
              />
              {t("settings:services.summary.active", { count: summary.active })}
            </span>
            {totalMem ? (
              <>
                <span aria-hidden>·</span>
                <span className="font-mono">{t("settings:services.summary.totalMem", { mem: totalMem })}</span>
              </>
            ) : null}
            {summary.exited > 0 ? (
              <>
                <span aria-hidden>·</span>
                <span className="text-warn">{t("settings:services.summary.exited", { count: summary.exited })}</span>
              </>
            ) : null}
          </div>
          <span className="text-caption text-muted-foreground">{t("settings:services.summary.refreshHint")}</span>
        </div>
      ) : null}

      {/* 错误提示（有旧数据时保留列表，在上方温和提示） */}
      {error ? (
        <div className="flex items-start gap-2 rounded-xl bg-destructive-soft px-3.5 py-2.5 text-xs text-destructive ring-1 ring-inset ring-destructive-border">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{t("settings:services.error")}</span>
        </div>
      ) : null}

      {/* 加载中 / 空状态 / 分组进程列表 */}
      {rows === undefined && !error ? (
        <div className="grid place-items-center py-14 text-muted-foreground">
          <LoaderCircle className="size-5 animate-spin" aria-hidden />
        </div>
      ) : groups.length === 0 && !error ? (
        <p className="m-0 rounded-xl bg-secondary/25 px-4 py-9 text-center text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
          {t("settings:services.empty")}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <section key={group.kind} data-service-group={group.kind} className="flex flex-col gap-1.5">
              <header className="flex items-center gap-2 px-0.5">
                <h3 className="m-0 text-caption font-semibold tracking-wider text-muted-foreground">
                  {t(GROUP_TITLE_KEY[group.kind])}
                </h3>
                <span className="rounded-full bg-secondary px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground tabular-nums">
                  {group.rows.length}
                </span>
              </header>
              <div className="divide-y divide-border overflow-hidden rounded-xl bg-group shadow-[inset_0_0_0_1px_var(--group-ring)]">
                {group.rows.map((row) => {
                  const id = processRowId(row);
                  const name = resolveProcessName(row, nameLookup);
                  return (
                    <ServiceRow
                      key={id}
                      row={row}
                      name={name}
                      now={now}
                      expanded={expandedIds.has(id)}
                      restarting={restartingKeys.has(row.key)}
                      onToggleStderr={() => toggleStderr(id)}
                      onRestart={() => void handleRestart(row, name)}
                    />
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export const SERVICES_SECTION: SettingsSection = {
  id: SERVICES_SECTION_ID,
  title: "settings:section.services",
  subtitle: "settings:services.subtitle",
  icon: <Server />,
  items: [
    {
      id: "services.list",
      name: "settings:section.services",
      note: "settings:services.subtitle",
      searchExtra: "settings:services.searchKeywords",
      bare: true,
      control: () => <ServicesManager />,
    },
  ],
};
