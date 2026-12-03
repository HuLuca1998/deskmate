import { Info, LoaderCircle, Plug, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { McpServerView } from "../../../../server/src/contract/mcp.ts";
import { useMcp, useMcpActions } from "../../hooks/use-mcp.ts";
import { usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { AddMcpDialog } from "./add-mcp-dialog.tsx";
import { consumeMcpFocus, matchesServerQuery, subscribeMcpFocus } from "./mcp-helpers.ts";
import { McpServerRow } from "./mcp-server-row.tsx";

const HIGHLIGHT_MS = 2200;

/**
 * MCP 集中管理面板（docs/adr-016-MCP集中管理.md，product.md 第 89 条）：
 * 汇总插件提供的工具与主人自己加的 MCP 服务；一行一个服务，点开管理目标、密钥、调用策略与单个工具。
 */
export function McpPanel() {
  const { t } = useT();
  const { view } = useMcp();
  const actions = useMcpActions();
  const { plugins } = usePlugins();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [highlighted, setHighlighted] = useState<string | undefined>(undefined);
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState("");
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

  // 从插件设置页跳过来时，展开并滚到对应的那一行
  const applyFocus = useCallback(() => {
    const id = consumeMcpFocus();
    if (!id) return;
    setQuery("");
    setExpanded((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setHighlighted(id);
    clearTimeout(highlightTimer.current);
    highlightTimer.current = setTimeout(() => setHighlighted(undefined), HIGHLIGHT_MS);
    requestAnimationFrame(() => {
      const el = containerRef.current?.querySelector<HTMLElement>(`[data-mcp-server="${CSS.escape(id)}"]`);
      el?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "nearest" });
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
  const filtered = useMemo(
    () => (query.trim() ? servers.filter((s) => matchesServerQuery(s, sourceLabelOf(s), query)) : servers),
    [query, servers, sourceLabelOf],
  );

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
    <div
      ref={containerRef}
      className="h-full overflow-y-auto bg-background text-foreground [background-image:var(--panel-glow)]"
    >
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5 px-5 pt-6 pb-20">
        {/* 顶栏：图标、标题、挂载会话状态与添加图标按钮 */}
        <header className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/12 text-primary shadow-[inset_0_0_0_1px_var(--border)]">
              <Plug className="size-5" aria-hidden />
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="m-0 text-lg font-semibold tracking-tight text-foreground">{t("mcp:title")}</h1>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary/75 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)] tabular-nums">
                  <i
                    aria-hidden
                    className={cn("size-1.5 rounded-full", mounts > 0 ? "bg-ok" : "bg-muted-foreground/45")}
                  />
                  {mounts > 0 ? t("mcp:mounts.active", { count: mounts }) : t("mcp:mounts.none")}
                </span>
              </div>
              <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("mcp:subtitle")}</p>
            </div>
          </div>

          <Button
            size="icon"
            title={addLabel}
            aria-label={addLabel}
            onClick={() => setAddOpen(true)}
            className="shrink-0"
          >
            <Plus />
          </Button>
        </header>

        {/* 摘要条与搜索（服务较多时露出搜索框） */}
        {servers.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground tabular-nums">
              {t("mcp:summary", { enabled: enabledServers, total: servers.length, tools: availableTools })}
            </span>
            {servers.length >= 3 ? (
              <div className="relative w-full sm:w-60">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={query}
                  placeholder={t("mcp:search")}
                  aria-label={t("mcp:search")}
                  className={cn("h-8 pl-8 text-xs select-text md:text-xs", query && "pr-7")}
                  onChange={(event) => setQuery(event.currentTarget.value)}
                />
                {query ? (
                  <button
                    type="button"
                    title={clearSearchLabel}
                    aria-label={clearSearchLabel}
                    onClick={() => setQuery("")}
                    className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 服务列表 / 加载 / 空状态 */}
        {view === undefined ? (
          <div className="grid place-items-center py-16 text-muted-foreground">
            <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
          </div>
        ) : servers.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3.5 rounded-2xl bg-card/70 px-6 py-14 text-center shadow-[inset_0_0_0_1px_var(--border)]">
            <span className="grid size-14 place-items-center rounded-2xl bg-secondary/80 text-primary shadow-[inset_0_0_0_1px_var(--border)]">
              <Plug className="size-6" aria-hidden />
            </span>
            <div className="flex max-w-sm flex-col gap-1">
              <b className="text-sm font-semibold text-foreground">{t("mcp:empty.title")}</b>
              <p className="m-0 text-xs leading-relaxed text-muted-foreground">{t("mcp:empty.note")}</p>
            </div>
            <Button
              size="icon-lg"
              title={addLabel}
              aria-label={addLabel}
              onClick={() => setAddOpen(true)}
              className="mt-1 rounded-full"
            >
              <Plus />
            </Button>
            <small className="text-[11px] text-muted-foreground/85">{t("mcp:empty.hint")}</small>
          </div>
        ) : filtered.length === 0 ? (
          <p className="m-0 rounded-xl bg-secondary/25 px-4 py-10 text-center text-xs text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
            {t("mcp:noMatch")}
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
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
        <footer className="flex items-start gap-2 px-1 text-[11.5px] leading-relaxed text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0 opacity-70" aria-hidden />
          <p className="m-0">{t("mcp:askNote")}</p>
        </footer>
      </div>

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
