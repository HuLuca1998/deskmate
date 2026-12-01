import type { DockviewApi, IDockviewPanelProps } from "dockview-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon, IconButton } from "../ui/icons.tsx";
import { markGroups } from "./mark-groups.ts";
import { CONTENT_PANELS, MENU_PANEL, panelMeta } from "./panels.ts";
import { useShell } from "./shell-context.ts";

/** 打开一个面板；已经开着就切过去。放进现有的内容分组里，一个都不剩时放在菜单右边 */
export function openPanel(api: DockviewApi, id: string): void {
  const existing = api.getPanel(id);
  if (existing) {
    existing.api.setActive();
    return;
  }
  const meta = panelMeta(id);
  if (!meta) return;
  const anchor = api.panels.find((panel) => panel.id !== MENU_PANEL);
  api.addPanel({
    id,
    component: id,
    title: meta.title,
    position: anchor
      ? { referencePanel: anchor.id, direction: "within" }
      : { referencePanel: MENU_PANEL, direction: "right" },
  });
}

interface MenuState {
  open: ReadonlySet<string>;
  active: string | undefined;
}

function readState(api: DockviewApi): MenuState {
  return {
    open: new Set(api.panels.map((p) => p.id)),
    active: api.activePanel?.id,
  };
}

/**
 * 菜单：通顶的一条侧栏（product.md 第 45、46 条）。最上面一条和别的面板的标签栏一样高，
 * 左边空给红绿灯、能拖着挪窗口；中间是面板列表；左下角是设置（第 43 条）。
 */
export function MenuPanel({ containerApi }: IDockviewPanelProps) {
  const shell = useShell();
  const [state, setState] = useState(() => readState(containerApi));
  const ref = useRef<HTMLDivElement>(null);

  // 菜单的内容是 dockview 建好分组之后才画进去的：画好了再做一次记号，不然第一眼菜单那组还带着标签栏
  useLayoutEffect(() => {
    const host = ref.current?.closest<HTMLElement>(".dock");
    if (host) markGroups(host);
  }, []);

  useEffect(() => {
    const refresh = () => setState(readState(containerApi));
    // 只在面板开关、切换时刷新；版面尺寸变化（拖分隔缝、菜单换档的每一帧）不用重画菜单
    const subs = [
      containerApi.onDidAddPanel(refresh),
      containerApi.onDidRemovePanel(refresh),
      containerApi.onDidActivePanelChange(refresh),
    ];
    return () => {
      for (const sub of subs) sub.dispose();
    };
  }, [containerApi]);

  return (
    <div className="pane pane-menu" ref={ref}>
      <div className="menu-top">
        <IconButton
          icon="sidebar"
          className="tb-btn"
          label="切换菜单：图标加文字、只有图标、隐藏"
          onClick={shell.toggleMenu}
        />
      </div>
      <nav className="menu-list" aria-label="面板">
        {CONTENT_PANELS.map((p) => {
          const open = state.open.has(p.id);
          const active = state.active === p.id;
          return (
            <button
              key={p.id}
              type="button"
              className={`menu-item${open ? " open" : ""}${active ? " active" : ""}`}
              title={p.title}
              aria-label={p.title}
              aria-current={active ? "page" : undefined}
              onClick={() => openPanel(containerApi, p.id)}
            >
              <Icon name={p.icon} />
              <span>{p.title}</span>
              <i />
            </button>
          );
        })}
      </nav>
      <div className="menu-foot">
        <button
          type="button"
          className="menu-item"
          title="设置（⌘,）"
          aria-label="设置"
          onClick={shell.openSettings}
        >
          <Icon name="settings" />
          <span>设置</span>
        </button>
      </div>
    </div>
  );
}
