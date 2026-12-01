import { useEffect, useRef, useState } from "react";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { Icon, IconButton } from "../icons/icons.tsx";
import { SettingRow } from "./controls.tsx";
import {
  matches,
  type SettingItem,
  type SettingsEnv,
  type SettingsSection,
} from "./sections.ts";

interface DialogProps {
  sections: readonly SettingsSection[];
  env: SettingsEnv;
  /** 打开时停在哪个分类 */
  tab: string;
  onTab(tab: string): void;
  onClose(): void;
}

function Rows({
  items,
  env,
}: {
  items: readonly SettingItem[];
  env: SettingsEnv;
}) {
  return (
    <>
      {items.map((item) => (
        <SettingRow
          key={item.id}
          name={item.name}
          note={item.note}
          block={item.block}
        >
          {item.control(env)}
        </SettingRow>
      ))}
    </>
  );
}

const shown = (env: SettingsEnv) => (item: SettingItem) =>
  item.visible ? item.visible(env) : true;

/**
 * 设置：盖在整个窗口上的居中对话框，左边搜索和分类，右边一行一项（product.md 第 43 条）。
 * 对话框只在打开时建一次；切换分类只换右边的内容，不重建（重建等于入场动画重播，看着像关了又开）。
 * 搜索跨全部分类，搜出来的按分类加小标题，清空后回到当前分类。Esc 关掉。
 */
export function SettingsDialog(props: DialogProps) {
  const { sections, env } = props;
  const [query, setQuery] = useState("");
  const [closing, setClosing] = useState(false);
  const layerRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const current = sections.find((s) => s.id === props.tab) ?? sections[0];

  const close = () => {
    const layer = layerRef.current;
    if (closing || !layer) return;
    setClosing(true);
    if (reducedMotion()) {
      props.onClose();
      return;
    }
    // 消失比出现快（docs/rules/08-motion.md §3），只动透明度
    layer
      .animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 130,
        easing: "ease-in",
      })
      .finished.then(props.onClose, props.onClose);
  };

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      // 搜着的时候先清搜索，再按一次才关
      if (query) setQuery("");
      else close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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
        duration: 140,
        easing: "ease-out",
      });
    }
  };

  const visible = shown(env);
  const results = query
    ? sections
        .map((s) => ({
          section: s,
          items: s.items.filter(visible).filter((i) => matches(i, query)),
        }))
        .filter((r) => r.items.length > 0)
    : [];

  return (
    <div
      className="set-layer"
      ref={layerRef}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="set-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
      >
        <header className="set-head">
          <b>设置</b>
          <IconButton icon="close" label="关闭设置" onClick={close} />
        </header>
        <div className="set-main">
          <nav className="set-nav">
            <label className="set-search">
              <Icon name="search" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                placeholder="搜索全部设置"
                aria-label="搜索全部设置"
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </label>
            <div className="set-group">
              {sections.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`menu-item${s.id === current?.id && !query ? " active" : ""}`}
                  onClick={() => pickTab(s.id)}
                >
                  <Icon name={s.icon} />
                  <span>{s.title}</span>
                </button>
              ))}
            </div>
          </nav>
          <div className="set-body" ref={bodyRef}>
            {query ? (
              results.length > 0 ? (
                results.map(({ section, items }) => (
                  <section key={section.id} className="set-sec">
                    <h3>{section.title}</h3>
                    <Rows items={items} env={env} />
                  </section>
                ))
              ) : (
                <p className="set-empty">没有找到匹配的设置项。</p>
              )
            ) : current ? (
              <>
                <h2>{current.title}</h2>
                <Rows items={current.items.filter(visible)} env={env} />
              </>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
