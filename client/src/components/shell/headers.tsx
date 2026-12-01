import type {
  IDockviewHeaderActionsProps,
  IDockviewPanelHeaderProps,
} from "dockview-react";
import { Icon, IconButton } from "../icons/icons.tsx";
import { panelMeta } from "./panels.ts";

/**
 * 标签：图标、名字、关闭的叉。组里只有一个面板时它是标题、不是页签，叉收起来，
 * 关闭交给标签栏右端那一个按钮——同时只露一处（docs/rules/06-ui.md §4）。这些由 dock.css 按结构切换。
 */
export function PanelTab({ api }: IDockviewPanelHeaderProps) {
  const meta = panelMeta(api.id);
  return (
    <div className="dtab">
      {meta ? <Icon name={meta.icon} /> : null}
      <span>{api.title ?? meta?.title ?? ""}</span>
      <button
        type="button"
        className="dtab-close"
        title="关闭"
        aria-label={`关闭${api.title ?? ""}`}
        // 按下时别让 dockview 当成开始拖页签
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          api.close();
        }}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

/** 标签栏右端：组里只有一个面板时显示「关闭」 */
export function RightActions({ activePanel }: IDockviewHeaderActionsProps) {
  return (
    <div className="hact">
      <IconButton
        icon="close"
        className="hact-btn hact-close"
        label={`关闭${activePanel?.title ?? ""}`}
        onClick={() => activePanel?.api.close()}
      />
    </div>
  );
}
