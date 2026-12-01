import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useT } from "../../i18n/use-t.ts";
import { DUR, EASE } from "../../lib/motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { matches, type SettingItem, type SettingsEnv, type SettingsSection } from "./sections.ts";
import { SettingRow } from "./setting-row.tsx";

interface DialogProps {
  open: boolean;
  sections: readonly SettingsSection[];
  env: SettingsEnv;
  /** 停在哪个分类 */
  tab: string;
  onTab(tab: string): void;
  onClose(): void;
}

const shown = (env: SettingsEnv) => (item: SettingItem) => (item.visible ? item.visible(env) : true);

/**
 * 设置：居中的对话框，左边搜索和分类，右边一行一项、控件靠右（product.md 第 43 条）。
 * 切换分类只换右边的内容，不重建对话框（重建等于入场动画重播，看着像关了又开，08-motion §4）。
 * 搜索跨全部分类，搜出来的按分类加小标题，清空后回到当前分类。Esc 先清搜索，再按一次才关。
 */
export function SettingsDialog(props: DialogProps) {
  const { t } = useT();
  const { sections, env } = props;
  const [query, setQuery] = useState("");
  const bodyRef = useRef<HTMLDivElement>(null);
  const current = sections.find((s) => s.id === props.tab) ?? sections[0];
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
    // 换了一页：回到顶上，内容淡入（只动透明度）
    body.scrollTop = 0;
    if (!reducedMotion()) {
      body.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: DUR[2],
        easing: EASE.outSoft,
      });
    }
  };

  const results = query
    ? sections
        .map((s) => ({
          section: s,
          items: s.items.filter(visible).filter((i) => matches(i, query, t)),
        }))
        .filter((r) => r.items.length > 0)
    : [];

  return (
    <Dialog open={props.open} onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent
        showCloseButton={false}
        className="flex h-[min(640px,calc(100%-56px))] w-[min(920px,calc(100%-56px))] max-w-none flex-col gap-0 overflow-hidden p-0 shadow-dialog sm:max-w-none"
        onKeyDownCapture={(event) => {
          // 搜着的时候 Esc 先清搜索
          if (event.key === "Escape" && query) {
            event.preventDefault();
            event.stopPropagation();
            setQuery("");
          }
        }}
      >
        <header className="flex h-[46px] shrink-0 items-center justify-between pr-2.5 pl-[18px] shadow-[inset_0_-1px_0_var(--border)]">
          <DialogTitle className="text-sm font-semibold">{t("settings:title")}</DialogTitle>
          <Button
            variant="ghost"
            size="icon-sm"
            title={t("common:close")}
            aria-label={t("common:close")}
            onClick={props.onClose}
          >
            <X />
          </Button>
        </header>
        <div className="grid min-h-0 flex-1 grid-cols-[212px_minmax(0,1fr)]">
          <nav className="flex flex-col gap-2.5 overflow-y-auto px-3 py-3.5 shadow-[inset_-1px_0_0_var(--border)]">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                autoFocus
                value={query}
                placeholder={t("settings:search")}
                aria-label={t("settings:search")}
                className="h-8 pl-8 select-text"
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </div>
            <div className="flex flex-col gap-0.5">
              {sections.map((s) => {
                const active = s.id === current?.id && !query;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => pickTab(s.id)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-[34px] items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4",
                      active && "bg-accent text-foreground hover:bg-accent",
                    )}
                  >
                    {s.icon}
                    <span>{t(s.title)}</span>
                  </button>
                );
              })}
            </div>
          </nav>
          <div ref={bodyRef} className="overflow-y-auto px-[22px] pt-[18px] pb-6">
            {query ? (
              results.length > 0 ? (
                results.map(({ section, items }) => (
                  <section key={section.id} className="mt-[18px] first:mt-0">
                    <h3 className="mb-1 text-[11px] font-semibold tracking-wide text-primary">{t(section.title)}</h3>
                    {items.map((item) => (
                      <SettingRow key={item.id} item={item} env={env} />
                    ))}
                  </section>
                ))
              ) : (
                <p className="mt-[18px] text-muted-foreground">{t("settings:empty")}</p>
              )
            ) : current ? (
              <>
                <h2 className="mb-1.5 text-[15px] font-semibold">{t(current.title)}</h2>
                {current.items.filter(visible).map((item) => (
                  <SettingRow key={item.id} item={item} env={env} />
                ))}
              </>
            ) : null}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
