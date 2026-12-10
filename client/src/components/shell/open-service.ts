import type { DockviewApi } from "dockview-react";
import type { OpenRequest } from "../../../../server/src/contract/open.ts";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { viewKey } from "../../../../server/src/contract/workbench.ts";
import { chatPanelId, isChatPanelId, sessionIdFromPanel } from "../../panels/chat/chat-panels.ts";
import { showWhenReady, workbenchOf } from "../../panels/chat/workbench/bus.ts";
import { viewOpener, viewOpenKey } from "../../panels/chat/workbench/views.ts";
import { sendOpen } from "../../plugins/open-bus.ts";
import { isPluginPanelId, openerPanel } from "../../plugins/plugin-panels.ts";
import { openPanel } from "./menu-panel.tsx";
import { placeOpen, sideWidth } from "./open-place.ts";
import { MENU_PANEL, panelMeta } from "./panels.ts";

/**
 * 「打开」中介在界面这一侧（docs/adr-022-打开中介与对话联动.md §2）：对话里点文件、agent 调工具、
 * 插件自己请求，都走到这里。挑一个声明了能处理的插件 → 把它的面板摆到对话右边 → 目标送进页面。
 * 从对话里来的先看会话插件（adr-023 §3.5）：有视图声明了能处理，就开在那个对话自己的工作台里。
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
  | "noHandler"
  /** 该开的面板固定在桌面上：这个窗口不动，由那个小窗口接（product.md 第 108 条） */
  | "pinned";

/** 发起的对话面板：请求里带了对话就用它；没带、或那个对话没开着，用正亮着的对话面板 */
function referencePanel(api: DockviewApi, session: string | undefined): string | undefined {
  const named = session === undefined ? undefined : chatPanelId(session);
  if (named && api.getPanel(named)) return named;
  const active = api.activePanel?.id;
  return active && isChatPanelId(active) ? active : undefined;
}

/**
 * 开在对话自己的工作台里。没有会话插件能处理、或者没有对话可挨着，回 undefined，由菜单面板那条老路接。
 * 对话面板藏在页签后面时工作台没挂着：主人点的、agent 开的先把对话切到前面，视图等工作台挂上再开；跟随的不动。
 */
function routeToWorkbench(
  api: DockviewApi,
  request: OpenRequest,
  plugins: readonly PluginInfo[],
): OpenResult | undefined {
  const opener = viewOpener(plugins, request.target);
  const chat = opener ? referencePanel(api, request.session) : undefined;
  const session = chat ? sessionIdFromPanel(chat) : undefined;
  if (!opener || !chat || !session) return undefined;
  const key = viewKey(opener.plugin, opener.view);
  const page = viewOpenKey(session, key);
  const delivery = { target: request.target, source: request.source };
  if (request.source === "follow") {
    return workbenchOf(session)?.showing(key) && sendOpen(page, delivery) ? "followed" : "skipped";
  }
  api.getPanel(chat)?.api.setActive();
  // 开不出来（对话让不出地方）时工作台自己提示过了，目标不留着
  if (showWhenReady(session, key)) sendOpen(page, delivery);
  return "opened";
}

export function routeOpen(api: DockviewApi, request: OpenRequest, plugins: readonly PluginInfo[]): OpenResult {
  const inWorkbench = routeToWorkbench(api, request, plugins);
  if (inWorkbench) return inWorkbench;
  const id = openerPanel(plugins, request.target);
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
