import { ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { Tip } from "../tooltip.tsx";
import {
  resolveSection,
  type SettingItem,
  type SettingsEnv,
  type SettingsSection,
  searchSections,
} from "./sections.ts";
import { SettingRow } from "./setting-row.tsx";

interface DialogProps {
  open: boolean;
  sections: readonly SettingsSection[];
  env: SettingsEnv;
  /** 停在哪个分类或插件子菜单 */
  tab: string;
  onTab(tab: string): void;
  onClose(): void;
}

const shown = (env: SettingsEnv) => (item: SettingItem) => (item.visible ? item.visible(env) : true);

/** 把同一页里的设置项按 group 分块，块内末行不画底线 */
function SectionItems({ items, env }: { items: readonly SettingItem[]; env: SettingsEnv }) {
  const { t } = useT();
  const blocks: Array<{ group?: string; items: SettingItem[] }> = [];
  for (const item of items) {
    const prev = blocks.at(-1);
    if (prev && prev.group === item.group) prev.items.push(item);
    else blocks.push({ group: item.group, items: [item] });
  }
  return (
    <>
      {blocks.map((block, index) => (
        <div key={block.group ?? `block-${index}`} className={cn("mt-6 first:mt-0")}>
          {block.group ? (
            <h3 className="mb-2 px-1 text-xs font-medium text-muted-foreground">{t(block.group)}</h3>
          ) : null}
          {/* 一组普通设置收进一张圆角卡片（macOS 设置的分组列表）；自己画整块界面的（bare）不再套卡，免得卡套卡 */}
          {block.items.some((item) => item.bare) ? (
            block.items.map((item, i) => (
              <SettingRow key={item.id} item={item} env={env} last={i === block.items.length - 1} />
            ))
          ) : (
            <div className="rounded-xl bg-group px-4 shadow-[inset_0_0_0_1px_var(--group-ring)]">
              {block.items.map((item, i) => (
                <SettingRow key={item.id} item={item} env={env} last={i === block.items.length - 1} />
              ))}
            </div>
          )}
        </div>
      ))}
    </>
  );
}

/**
 * 设置：居中的对话框，左边搜索、分类和插件子菜单，右边抬头加按组分块的设置项（product.md 第 43、69 条）。
 * 切换分类只换右边的内容，不重建对话框（重建等于入场动画重播，看着像关了又开，08-motion §4）。
 * 搜索跨全部分类和所有插件子菜单，搜出来的按分类加小标题，清空后回到当前分类。Esc 先清搜索，再按一次才关。
 */
export function SettingsDialog(props: DialogProps) {
  const { t } = useT();
  const { sections, env } = props;
  const [query, setQuery] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);
  const resolved = resolveSection(sections, props.tab);
  const current = resolved?.section;
  const parent = resolved?.parent;
  const visible = shown(env);

  // 关掉再打开时，搜索框清空
  useEffect(() => {
    if (!props.open) setQuery("");
  }, [props.open]);

  const pickTab = (id: string) => {
    if (id === current?.id && !query) return;
    setQuery("");
    props.onTab(id);
    const body = bodyRef.current;
    if (!body) return;
    // 换了一页：回到顶上，内容淡入（只动透明度；减少动态效果时仍保留缩短后的淡入，08-motion §6）
    body.scrollTop = 0;
    body.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: reducedMotion() ? DUR[1] : DUR[2],
      easing: EASE.outSoft,
    });
  };

  // 打开那一刻焦点在谁身上：关掉时还给它
  const opener = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (props.open) opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, [props.open]);

  const fullEnv: SettingsEnv = { ...env, openTab: pickTab };
  const results = query ? searchSections(sections, query, fullEnv, t) : [];
  const clearSearch = t("settings:clearSearch");

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent
        showCloseButton={false}
        // 关掉后焦点回到打开它的那个东西；那是主人菜单里的一项、已经没了，就回主人菜单按钮，别丢到 body（找茬外壳 #16）
        finalFocus={() => {
          const from = opener.current;
          if (from?.isConnected) return from;
          return document.querySelector<HTMLElement>("[data-owner-menu-trigger]") ?? true;
        }}
        className="flex h-[min(660px,calc(100%-48px))] w-[min(940px,calc(100%-48px))] max-w-none flex-col gap-0 overflow-hidden p-0 shadow-dialog sm:max-w-none"
        onKeyDownCapture={(event) => {
          // 搜着的时候 Esc 先清搜索
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }
        }}
      >
        <header className="flex h-[52px] shrink-0 items-center justify-between pr-3 pl-5">
          <DialogTitle className="truncate text-sm font-semibold">{t("settings:title")}</DialogTitle>
          <Tip label={t("common:close")} shortcut="Esc" side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("common:close")}
              onClick={props.onClose}
              className="rounded-md"
            >
              <X />
            </Button>
          </Tip>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[224px_minmax(0,1fr)]">
          <nav className="flex flex-col gap-3 overflow-y-auto overscroll-contain px-3 pt-1 pb-3.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                type="search"
                value={query}
                placeholder={t("settings:search")}
                aria-label={t("settings:search")}
                className={cn(
                  // 原生搜索框自带的清除叉藏掉，只留自己画的那一个
                  "h-8 pl-8 select-text [&::-webkit-search-cancel-button]:appearance-none",
                  query && "pr-7",
                )}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
              {query ? (
                <Tip label={clearSearch}>
                  <button
                    type="button"
                    aria-label={clearSearch}
                    onClick={() => setQuery("")}
                    className="dm-press-icon absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <X className="size-3.5" />
                  </button>
                </Tip>
              ) : null}
            </div>
            <div className="flex flex-col gap-0.5">
              {sections.map((s) => {
                const active = s.id === current?.id && !query;
                const childActive = !query && parent?.id === s.id;
                const hasChildren = (s.children?.length ?? 0) > 0;
                return (
                  <div key={s.id} className="flex flex-col">
                    <button
                      type="button"
                      onClick={() => pickTab(s.id)}
                      aria-label={t(s.title)}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "dm-press flex h-[34px] items-center gap-2.5 rounded-md px-2.5 text-body font-medium text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4 [&_svg]:shrink-0 [&_[data-slot=agent-icon]]:size-4 [&_[data-slot=agent-icon]]:shrink-0",
                        childActive && "text-foreground",
                        active && "bg-accent text-foreground hover:bg-accent",
                      )}
                    >
                      <span aria-hidden="true" className="contents">
                        {s.icon}
                      </span>
                      <span className="truncate">{t(s.title)}</span>
                      {s.badge}
                    </button>
                    {hasChildren ? (
                      <div className="mt-0.5 mb-1 ml-[17px] flex flex-col gap-0.5 border-l border-border pl-2.5">
                        {s.children?.map((child) => {
                          const subActive = child.id === current?.id && !query;
                          return (
                            <button
                              key={child.id}
                              type="button"
                              onClick={() => pickTab(child.id)}
                              aria-label={t(child.title)}
                              aria-current={subActive ? "page" : undefined}
                              className={cn(
                                "dm-press flex h-[30px] items-center gap-2 rounded-md px-2 text-body font-medium text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5 [&_svg]:shrink-0 [&_[data-slot=agent-icon]]:size-3.5 [&_[data-slot=agent-icon]]:shrink-0",
                                subActive && "bg-accent text-foreground hover:bg-accent",
                              )}
                            >
                              <span aria-hidden="true" className="contents">
                                {child.icon}
                              </span>
                              <span className="truncate">{t(child.title)}</span>
                              {child.badge}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </nav>
          <div ref={bodyRef} className="overflow-y-auto overscroll-contain pt-1 pr-7 pb-8 pl-4">
            {query ? (
              results.length > 0 ? (
                results.map(({ section, parent: hitParent, items }) => (
                  <section key={section.id} className="mt-5 first:mt-0">
                    <button
                      type="button"
                      onClick={() => pickTab(section.id)}
                      className="dm-press mb-1 inline-flex items-center gap-1 rounded text-caption font-semibold tracking-wide text-primary-text outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {hitParent ? (
                        <>
                          <span>{t(hitParent.title)}</span>
                          <ChevronRight className="size-3 opacity-70" />
                        </>
                      ) : null}
                      <span>{t(section.title)}</span>
                    </button>
                    {items.map((item, i) => (
                      <SettingRow key={item.id} item={item} env={fullEnv} last={i === items.length - 1} />
                    ))}
                  </section>
                ))
              ) : (
                <p className="mt-5 text-sm text-muted-foreground">{t("settings:empty")}</p>
              )
            ) : current ? (
              <>
                <div className="mb-5 pt-3">
                  {parent ? (
                    <button
                      type="button"
                      onClick={() => pickTab(parent.id)}
                      className="dm-press mb-1 inline-flex items-center gap-0.5 rounded text-caption font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ChevronLeft className="size-3 opacity-70" />
                      <span>{t(parent.title)}</span>
                    </button>
                  ) : null}
                  <div className="flex items-center gap-2.5 [&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground [&_[data-slot=agent-icon]]:size-5 [&_[data-slot=agent-icon]]:shrink-0 [&_[data-slot=agent-icon]]:text-muted-foreground">
                    {current.icon}
                    <h2 className="text-[22px] leading-tight font-semibold tracking-[-0.015em]">{t(current.title)}</h2>
                  </div>
                  {current.subtitle ? (
                    <p className="mt-1.5 mb-0 max-w-[60ch] text-body leading-relaxed text-muted-foreground">
                      {t(current.subtitle)}
                    </p>
                  ) : null}
                </div>
                <SectionItems items={current.items.filter(visible)} env={fullEnv} />
              </>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
