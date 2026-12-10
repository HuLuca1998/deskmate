import { Info, LoaderCircle, Plug, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { McpServerView } from "../../../../../server/src/contract/mcp.ts";
import { useMcp, useMcpActions } from "../../../hooks/use-mcp.ts";
import { usePlugins } from "../../../hooks/use-plugins.ts";
import { useT } from "../../../i18n/use-t.ts";
import { reducedMotion } from "../../../lib/reduced-motion.ts";
import { pluginTextKey } from "../../../plugins/plugin-text.ts";
import { Tip } from "../../tooltip.tsx";
import type { SettingsSection } from "../sections.ts";
import { Segmented } from "../segmented.tsx";
import { AddMcpDialog } from "./add-mcp-dialog.tsx";
import { consumeMcpFocus, matchesServerQuery, subscribeMcpFocus } from "./mcp-helpers.ts";
import { McpServerRow } from "./mcp-server-row.tsx";

export const MCP_SECTION_ID = "mcp";

const HIGHLIGHT_MS = 2200;
type SourceFilter = "all" | "plugin" | "owner";

/** 左侧设置导航里的徽标：有服务出错或漏密钥时亮状态点，其余展示服务数 */
function McpBadge() {
  const { view } = useMcp();
  const servers = view?.servers ?? [];
  if (servers.length === 0) return null;
  const hasError = servers.some((s) => s.enabled && s.status === "error");
  const hasMissingSecret = servers.some((s) => s.enabled && s.secrets.some((sec) => !sec.set));
  return (
    <span className="ml-auto inline-flex items-center gap-1.5">
      {hasError ? (
        <i aria-hidden className="size-1.5 rounded-full bg-destructive" />
      ) : hasMissingSecret ? (
        <i aria-hidden className="size-1.5 rounded-full bg-warn" />
      ) : null}
      <span className="rounded-full bg-secondary px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground tabular-nums">
        {servers.length}
      </span>
    </span>
  );
}

/**
 * 设置里的「MCP」集中管理页（docs/adr-016-MCP集中管理.md 2026-12-07 补记，product.md 第 89、101 条）：
 * 抬头已由 SettingsDialog 统一画出，这里直接以紧凑总览条（挂载态、服务与工具计数、添加按钮）开头，
 * 服务多时提供来源切换与列表搜索，单卡展开后工具区采用双层宽行与限高滚动以适配设置对话框宽度。
 */
function McpManager() {
  const { t } = useT();
  const { view } = useMcp();
  const actions = useMcpActions();
  const { plugins } = usePlugins();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [highlighted, setHighlighted] = useState<string | undefined>(undefined);
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const containerRef = useRef<HTMLDivElement>(null);
  const highlightTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const pluginIds = useMemo(() => new Set(plugins.map((p) => p.manifest.id)), [plugins]);
  const sourceLabelOf = useCallback(
    (server: McpServerView) => {
      if (server.source.kind === "owner") return t("mcp:source.owner");
      return pluginIds.has(server.source.plugin) ? t(pluginTextKey.name(server.source.plugin)) : server.source.plugin;
    },
    [pluginIds, t],
  );

  // 从插件设置子菜单跳过来时，切回「全部」、清空搜索、展开并滚到对应的那一行
  const applyFocus = useCallback(() => {
    const id = consumeMcpFocus();
    if (!id) return;
    setQuery("");
    setSourceFilter("all");
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setHighlighted(id);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlighted(undefined), HIGHLIGHT_MS);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = containerRef.current?.querySelector<HTMLElement>(`[data-mcp-server="${CSS.escape(id)}"]`);
        el?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "nearest" });
      });
    });
  }, []);

  useEffect(() => {
    applyFocus();
    const off = subscribeMcpFocus(applyFocus);
    return () => {
      off();
      clearTimeout(highlightTimer.current);
    };
  }, [applyFocus]);

  const servers = view?.servers ?? [];
  const mounts = view?.mounts ?? 0;
  const enabledServers = servers.filter((s) => s.enabled).length;
  const availableTools = servers.reduce(
    (sum, s) => sum + (s.enabled ? s.tools.filter((tool) => tool.enabled).length : 0),
    0,
  );
  const hasPluginServers = servers.some((s) => s.source.kind === "plugin");
  const hasOwnerServers = servers.some((s) => s.source.kind === "owner");
  const showSourceFilter = hasPluginServers && hasOwnerServers;
  const showSearch = servers.length >= 3;

  // 如果当前筛选分类已经没有服务，自动回退到「全部」
  useEffect(() => {
    if (sourceFilter !== "all" && !showSourceFilter) setSourceFilter("all");
  }, [showSourceFilter, sourceFilter]);

  const filtered = useMemo(() => {
    return servers.filter((s) => {
      if (sourceFilter !== "all" && s.source.kind !== sourceFilter) return false;
      if (query.trim() && !matchesServerQuery(s, sourceLabelOf(s), query)) return false;
      return true;
    });
  }, [query, servers, sourceFilter, sourceLabelOf]);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const addLabel = t("mcp:addButton");
  const clearSearchLabel = t("mcp:clearSearch");
  const pending = {
    server: actions.updateServer.pending,
    tool: actions.updateTool.pending,
    secret: actions.updateSecret.pending,
    restart: actions.restart.pending,
    remove: actions.remove.pending,
  };

  return (
    <div ref={containerRef} className="flex flex-col gap-3.5">
      {/* 紧凑网关状态与操作栏（空状态无操作时收成轻状态行，避免与下方空卡片叠双框） */}
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-2.5",
          servers.length > 0
            ? "rounded-xl bg-secondary/35 px-3.5 py-2.5 shadow-[inset_0_0_0_1px_var(--border)]"
            : "px-0.5 py-0.5",
        )}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <i aria-hidden className={cn("size-1.5 rounded-full", mounts > 0 ? "bg-ok" : "bg-muted-foreground/45")} />
            {mounts > 0 ? t("mcp:mounts.active", { count: mounts }) : t("mcp:mounts.none")}
          </span>
          {servers.length > 0 ? (
            <>
              <span aria-hidden className="text-muted-foreground">
                ·
              </span>
              <span>{t("mcp:summary", { enabled: enabledServers, total: servers.length, tools: availableTools })}</span>
            </>
          ) : null}
        </div>
        {servers.length > 0 ? (
          <Tip label={addLabel}>
            <Button
              size="icon-sm"
              aria-label={addLabel}
              onClick={() => setAddOpen(true)}
              className="dm-touch-target shrink-0 rounded-md"
            >
              <Plus />
            </Button>
          </Tip>
        ) : null}
      </div>

      {/* 来源筛选与列表搜索（仅在需要时出现，减少小列表干扰） */}
      {showSourceFilter || showSearch ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {showSourceFilter ? (
            <Segmented<SourceFilter>
              label={t("mcp:filter.label")}
              value={sourceFilter}
              options={[
                { value: "all", label: t("mcp:filter.all") },
                { value: "plugin", label: t("mcp:filter.plugin") },
                { value: "owner", label: t("mcp:filter.owner") },
              ]}
              onChange={setSourceFilter}
            />
          ) : (
            <span />
          )}
          {showSearch ? (
            <div className="relative w-full sm:w-56">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                placeholder={t("mcp:search")}
                aria-label={t("mcp:search")}
                className={cn("h-8 pl-8 text-xs select-text md:text-xs", query && "pr-7")}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
              {query ? (
                <Tip label={clearSearchLabel}>
                  <button
                    type="button"
                    aria-label={clearSearchLabel}
                    onClick={() => setQuery("")}
                    className="dm-press-icon dm-touch-target absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3.5" />
                  </button>
                </Tip>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 服务列表 / 加载 / 空状态 */}
      {view === undefined ? (
        <div className="grid place-items-center py-14 text-muted-foreground">
          <LoaderCircle className="size-5 animate-spin" aria-hidden />
        </div>
      ) : servers.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-2xl bg-card/70 px-6 py-12 text-center shadow-[inset_0_0_0_1px_var(--border)]">
          <span className="grid size-12 place-items-center rounded-2xl bg-secondary/75 text-primary">
            <Plug className="size-5" aria-hidden />
          </span>
          <div className="flex max-w-sm flex-col gap-1">
            <b className="text-sm font-semibold text-foreground">{t("mcp:empty.title")}</b>
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("mcp:empty.note")}</p>
          </div>
          <Tip label={addLabel}>
            <Button
              size="icon"
              data-mcp-empty-add=""
              aria-label={addLabel}
              onClick={() => setAddOpen(true)}
              className="dm-touch-target mt-1 rounded-lg"
            >
              <Plus />
            </Button>
          </Tip>
        </div>
      ) : filtered.length === 0 ? (
        <p className="m-0 rounded-xl bg-secondary/25 px-4 py-9 text-center text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
          {t("mcp:noMatch")}
        </p>
      ) : (
        <div className="flex flex-col gap-2">
          {filtered.map((server) => (
            <McpServerRow
              key={server.id}
              server={server}
              sourceLabel={sourceLabelOf(server)}
              expanded={expanded.has(server.id)}
              highlighted={highlighted === server.id}
              pending={pending}
              onToggleExpand={() => toggleExpand(server.id)}
              onUpdateServer={(patch) => void actions.updateServer.run(server.id, patch)}
              onUpdateTool={(tool, patch) => void actions.updateTool.run(server.id, tool, patch)}
              onUpdateSecret={async (name, value) => Boolean(await actions.updateSecret.run(server.id, name, value))}
              onRestart={async () => Boolean(await actions.restart.run(server.id))}
              onRemove={async () => Boolean(await actions.remove.run(server.id))}
            />
          ))}
        </div>
      )}

      {/* 「每次问我」当前效果的温和说明 */}
      <footer className="flex items-start gap-2 px-0.5 pt-0.5 text-caption leading-relaxed text-muted-foreground">
        <Info className="mt-0.5 size-3.5 shrink-0 opacity-70" aria-hidden />
        <p className="m-0">{t("mcp:askNote")}</p>
      </footer>

      <AddMcpDialog
        open={addOpen}
        pending={actions.addConfig.pending || actions.addServer.pending}
        onClose={() => setAddOpen(false)}
        onAddConfig={async (config) => Boolean(await actions.addConfig.run(config))}
        onAddServer={async (server) => Boolean(await actions.addServer.run(server))}
      />
    </div>
  );
}

export const MCP_SECTION: SettingsSection = {
  id: MCP_SECTION_ID,
  title: "mcp:title",
  subtitle: "mcp:subtitle",
  icon: <Plug />,
  badge: <McpBadge />,
  items: [
    {
      id: "mcp.manager",
      name: "mcp:title",
      note: "mcp:subtitle",
      searchExtra: "mcp:searchKeywords",
      bare: true,
      control: () => <McpManager />,
    },
  ],
};
