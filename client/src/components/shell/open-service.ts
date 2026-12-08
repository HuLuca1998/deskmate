import type { DockviewApi } from "dockview-react";
import { type OpenRequest, pickOpener } from "../../../../server/src/contract/open.ts";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { chatPanelId, isChatPanelId } from "../../panels/chat/chat-panels.ts";
import { sendOpen } from "../../plugins/open-bus.ts";
import { isLive, isPluginPanelId, pluginPanelId } from "../../plugins/plugin-panels.ts";
import { openPanel } from "./menu-panel.tsx";
import { placeOpen, sideWidth } from "./open-place.ts";
import { MENU_PANEL, panelMeta } from "./panels.ts";

/**
 * 「打开」中介在界面这一侧（docs/adr-022-打开中介与对话联动.md §2）：对话里点文件、agent 调工具、
 * 插件自己请求，都走到这里。挑一个声明了能处理的插件 → 把它的面板摆到对话右边 → 目标送进页面。
 * 这里不认识任何插件：只看清单里的 opens。
 */
export type OpenResult =
  /** 面板开好（或切过去）了，目标已交给页面 */
  | "opened"
  /** follow：页面正露着，交给它了；要不要跟由它自己定 */
  | "followed"
  /** follow：页面没开或没露着，什么都没做 */
  | "skipped"
  /** 没有开着的插件声明能处理这种目标 */
  | "noHandler";

/** 发起的对话面板：请求里带了对话就用它；没带、或那个对话没开着，用正亮着的对话面板 */
function referencePanel(api: DockviewApi, session: string | undefined): string | undefined {
  const named = session === undefined ? undefined : chatPanelId(session);
  if (named && api.getPanel(named)) return named;
  const active = api.activePanel?.id;
  return active && isChatPanelId(active) ? active : undefined;
}

export function routeOpen(api: DockviewApi, request: OpenRequest, plugins: readonly PluginInfo[]): OpenResult {
  const opener = pickOpener(
    plugins.filter(isLive).map((p) => p.manifest),
    request.target,
  );
  const id = opener ? pluginPanelId(opener.plugin, opener.menu) : undefined;
  if (!id || !panelMeta(id)?.plugin) return "noHandler";
  const delivery = { target: request.target, source: request.source };
  if (request.source === "follow") return sendOpen(id, delivery) ? "followed" : "skipped";

  const reference = referencePanel(api, request.session);
  const place = placeOpen(
    api.panels
      .filter((p) => p.id !== MENU_PANEL)
      .map((p) => ({ id: p.id, group: p.group.id, side: isPluginPanelId(p.id) })),
    id,
    reference,
  );
  switch (place.kind) {
    case "activate":
      api.getPanel(id)?.api.setActive();
      break;
    case "move": {
      const panel = api.getPanel(id);
      const to = api.getPanel(place.into ?? place.reference);
      // 挪到对话右边另起一组也要守住两边的保底宽度：分不出来就留在原地、只切过去
      const width = place.into ? undefined : sideWidth(to?.api.width ?? 0);
      if (panel && to && (place.into || width !== undefined)) {
        panel.api.moveTo({ group: to.group, position: place.into ? "center" : "right" });
        if (width !== undefined) panel.group.api.setSize({ width });
      }
      panel?.api.setActive();
      break;
    }
    case "within":
      api.addPanel({
        id,
        component: "plugin",
        title: id,
        position: { referencePanel: place.reference, direction: "within" },
      });
      break;
    case "right": {
      const width = sideWidth(api.getPanel(place.reference)?.api.width ?? 0);
      api.addPanel({
        id,
        component: "plugin",
        title: id,
        // 对话那一组分不出两边的宽度时叠成页签（窄窗口的滑入盖层是界面的事，设计稿 J）
        position: { referencePanel: place.reference, direction: width === undefined ? "within" : "right" },
        ...(width === undefined ? {} : { initialWidth: width }),
      });
      break;
    }
    case "default":
      openPanel(api, id);
  }
  sendOpen(id, delivery);
  return "opened";
}
