import { Check, Cpu, LayoutGrid, PanelTop, RotateCcw, Search, SlidersHorizontal, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import type { Settings } from "../../../../server/src/contract/settings.ts";
import { useEditing } from "../../hooks/use-editing.ts";
import { useEvents } from "../../hooks/use-events.ts";
import { useLook } from "../../hooks/use-look.ts";
import { useSettings } from "../../hooks/use-settings.ts";
import { useT } from "../../i18n/use-t.ts";
import { linger } from "../../lib/linger.ts";
import { addItem } from "../../panels/home/edit-grid.ts";
import { type CellSize, HOME_GRID, HOME_GRID_MAX, placeItems } from "../../panels/home/grid.ts";
import { useHomeWidgets } from "../../widgets/home-widgets.ts";
import { canGoOn, categoryOf, type WidgetSpec } from "../../widgets/registry.ts";
import { Tip } from "../tooltip.tsx";
import { LibraryCard } from "./library-card.tsx";
import { LibraryIslandSettings } from "./library-island-settings.tsx";
import { useLibraryDrag } from "./use-library-drag.ts";

/** 左边的分类：全部、能上岛的、再按组件 id 的前缀 */
type Group = "all" | "island" | string;
const ICONS: Record<string, ReactNode> = {
  all: <LayoutGrid />,
  island: <PanelTop />,
  system: <Cpu />,
  demo: <Sparkles />,
};

/**
 * 退出编辑后小样再留这么久才拆：窗口是藏着预热的，小样一直挂着会一直画（时钟每秒跳、监控每秒刷），
 * 藏着的这一窗口实测白占显卡一百多 MB，还让插件以为组件露着、后台一直跑（adr-035）。
 * 留一会儿是为了退出又马上进编辑时不用重画。
 */
const KEEP_AFTER_EDIT_MS = 3_000;

/** 在编辑就挂着小样；退出编辑 KEEP_AFTER_EDIT_MS 后拆掉 */
function useShowPreviews(editing: boolean): boolean {
  const [show, setShow] = useState(editing);
  useEffect(() => linger(editing, KEEP_AFTER_EDIT_MS, setShow), [editing]);
  return editing || show;
}

/** 叫界面做事的推送归客户端窗口管，组件库不接 */
const IGNORE_UI = { openSettings() {}, closeSettings() {}, resetDock() {} };

/**
 * 组件库窗口（product.md 第 48、49 条；server/src/windows/library-window.ts）：进编辑时开。
 * 左边搜索和分类，右边按分类排着每个组件、每种尺寸的活小样；点一下放到首页的第一个空位。
 * 也能按住拖到首页、灵动岛（use-library-drag.ts，影子画在整屏的影子层上）。右上角「完成」退出编辑，窗口跟着关。
 */
export function LibraryApp({ initial }: { initial: Settings }) {
  const { t } = useT();
  const { settings, patch } = useSettings(initial);
  useLook(settings);
  useEvents(IGNORE_UI);
  const { editing, setEditing } = useEditing();
  const previews = useShowPreviews(editing);
  const home = useHomeWidgets();
  const drag = useLibraryDrag();
  const [group, setGroup] = useState<Group>("all");
  const [query, setQuery] = useState("");
  const [showIslandSettings, setShowIslandSettings] = useState(true);
  const specs = useMemo(() => home.registry.list(), [home.registry]);
  const groups = useMemo(() => ["all", "island", ...new Set(specs.map(categoryOf))], [specs]);
  // 已选分类在插件停用后消失时自动回落到「全部」，不卡在空列表里
  const activeGroup = groups.includes(group) ? group : "all";

  const countOf = (g: Group) =>
    g === "all"
      ? specs.length
      : g === "island"
        ? specs.filter((s) => canGoOn(s, "island")).length
        : specs.filter((s) => categoryOf(s) === g).length;

  const q = query.trim().toLowerCase();
  const shown = specs.filter(
    (s) =>
      (activeGroup === "all" || (activeGroup === "island" ? canGoOn(s, "island") : categoryOf(s) === activeGroup)) &&
      (!q || `${t(s.name)} ${t(s.description)} ${s.id}`.toLowerCase().includes(q)),
  );
  const sections = [...new Set(shown.map(categoryOf))];

  /** 放到首页的第一个空位；放不下就说一声 */
  const pick = (spec: WidgetSpec, size: CellSize) => {
    if (drag.shouldIgnoreClick()) return;
    const items = placeItems(home.layout, home.registry.sizesOf, HOME_GRID_MAX);
    const hidden = home.layout.filter((raw) => !items.some((i) => i.key === raw.key));
    const next = addItem(items, spec.id, size, HOME_GRID) ?? addItem(items, spec.id, size, HOME_GRID_MAX);
    if (!next) {
      toast.error(t("shell:library.full"));
      return;
    }
    home.save([...next, ...hidden]);
    toast.success(t("shell:library.added", { name: t(spec.name) }));
  };

  /** 分类的名字：全部、灵动岛、内置的几组走词条；插件那一组用插件自己的名字 */
  const label = (g: Group) => {
    if (g === "all" || g === "island") return t(`shell:library.${g}`);
    const named = specs.find((s) => categoryOf(s) === g && s.groupName)?.groupName;
    return named ?? t(`shell:library.group.${g}`);
  };

  return (
    <div className="flex h-full flex-col bg-background text-foreground">
      <header className="flex h-11 shrink-0 items-center gap-1 pr-1.5 pl-4 shadow-[inset_0_-1px_0_var(--border)] select-none [-webkit-app-region:drag]">
        <b className="text-body font-semibold">{t("shell:library.title")}</b>
        <Tip label={t("shell:library.islandSettings")} side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-pressed={showIslandSettings}
            className={cn(
              "ml-auto [-webkit-app-region:no-drag]",
              showIslandSettings
                ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover"
                : "text-muted-foreground",
            )}
            aria-label={t("shell:library.islandSettings")}
            onClick={() => setShowIslandSettings((v) => !v)}
          >
            <SlidersHorizontal />
          </Button>
        </Tip>
        <Tip label={t("shell:home.done")} side="bottom">
          <Button
            variant="default"
            size="icon-sm"
            className="[-webkit-app-region:no-drag]"
            aria-label={t("shell:home.done")}
            onClick={() => setEditing(false)}
          >
            <Check />
          </Button>
        </Tip>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav className="flex w-[136px] shrink-0 flex-col gap-0.5 p-2 shadow-[inset_-1px_0_0_var(--border)]">
          <div className="relative mb-1.5">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              placeholder={t("shell:library.search")}
              aria-label={t("shell:library.search")}
              className="h-7 pl-7 text-xs"
            />
          </div>
          {groups.map((g) => (
            <button
              key={g}
              type="button"
              aria-pressed={activeGroup === g}
              onClick={() => setGroup(g)}
              className={cn(
                "dm-press flex h-7 items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3.5",
                activeGroup === g && "bg-accent font-medium text-foreground",
              )}
            >
              {ICONS[g] ?? <LayoutGrid />}
              <span className="truncate">{label(g)}</span>
              <span className="ml-auto font-mono text-2xs text-muted-foreground/80 tabular-nums">{countOf(g)}</span>
            </button>
          ))}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {showIslandSettings ? <LibraryIslandSettings island={settings.island} patch={patch} /> : null}
          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-4 p-3">
              {(previews ? sections : []).map((section) => (
                <section key={section} className="flex flex-col gap-1.5">
                  <h3 className="px-1.5 text-caption font-semibold tracking-wide text-muted-foreground uppercase">
                    {label(section)}
                  </h3>
                  <div className="flex flex-wrap gap-1">
                    {shown
                      .filter((s) => categoryOf(s) === section)
                      .map((spec) => {
                        // 每个组件在组件库只露一张默认卡片，拖到首页或灵动岛后再用右下角弧形手柄改尺寸（product.md 第 77 条）
                        const size =
                          activeGroup === "island"
                            ? (spec.sizes.find((s) => canGoOn(spec, "island", s)) ?? spec.sizes[0])
                            : spec.sizes[0];
                        if (!size) return null;
                        return (
                          <LibraryCard
                            key={spec.id}
                            spec={spec}
                            size={size}
                            onPick={() => pick(spec, size)}
                            onGrab={(event) => drag.begin(event, spec.id, size)}
                          />
                        );
                      })}
                  </div>
                </section>
              ))}
              {previews && sections.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2.5 py-12 text-center">
                  <span className="grid size-9 place-items-center rounded-xl bg-secondary/70 text-muted-foreground ring-1 ring-inset ring-border">
                    <Search className="size-4" aria-hidden />
                  </span>
                  <p className="text-xs text-muted-foreground">
                    {q ? t("shell:library.emptyQuery", { query: query.trim() }) : t("shell:library.empty")}
                  </p>
                  {q || activeGroup !== "all" ? (
                    <Tip label={t("shell:library.resetFilter")} side="bottom">
                      <Button
                        variant="secondary"
                        size="icon-sm"
                        aria-label={t("shell:library.resetFilter")}
                        onClick={() => {
                          setQuery("");
                          setGroup("all");
                        }}
                      >
                        <RotateCcw />
                      </Button>
                    </Tip>
                  ) : null}
                </div>
              ) : null}
            </div>
          </ScrollArea>
        </div>
      </div>
      <footer className="flex h-8 shrink-0 items-center gap-1.5 px-4 text-caption text-muted-foreground shadow-[inset_0_1px_0_var(--border)]">
        <PanelTop className="size-3" aria-hidden />
        {t("shell:library.hint")}
      </footer>
    </div>
  );
}
