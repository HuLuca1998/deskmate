import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OpenRequest } from "../../server/src/contract/open.ts";
import type { PermissionId } from "../../server/src/contract/permissions.ts";
import type { PluginInfo } from "../../server/src/contract/plugins/info.ts";
import type { Settings } from "../../server/src/contract/settings.ts";
import { closeClient } from "./api/island.ts";
import { PermissionDialog } from "./components/permissions/permission-dialog.tsx";
import { ABOUT_SECTION } from "./components/settings/about-section.tsx";
import { AGY_SECTION } from "./components/settings/agent/agy-section.tsx";
import { CODEX_SECTION } from "./components/settings/codex/codex-section.tsx";
import { ENVIRONMENT_SECTION } from "./components/settings/environment/environment-section.tsx";
import { GENERAL_SECTION } from "./components/settings/general-section.tsx";
import { ISLAND_SECTION } from "./components/settings/island-section.tsx";
import { LOOK_SECTION } from "./components/settings/look-section.tsx";
import { MCP_SECTION } from "./components/settings/mcp/mcp-section.tsx";
import { PERMISSIONS_SECTION } from "./components/settings/permissions-section.tsx";
import { PLUGIN_MARKET_SECTION } from "./components/settings/plugin-market-section.tsx";
import { usePluginsSection } from "./components/settings/plugins-section.tsx";
import { SettingsDialog } from "./components/settings/settings-dialog.tsx";
import { type DockControls, DockShell } from "./components/shell/dock.tsx";
import { nextMenuMode } from "./components/shell/menu.ts";
import { showOpenNoHandlerToast } from "./components/shell/open-no-handler-toast.tsx";
import { OpenTarget, Shell, type ShellContext } from "./components/shell/shell-context.ts";
import { TopBarBackground, TopBarButtons } from "./components/shell/top-bar.tsx";
import { WorkspaceGrantDialog } from "./components/workspace/workspace-grant-dialog.tsx";
import { useAction } from "./hooks/use-action.ts";
import { useAppInfo } from "./hooks/use-app-info.ts";
import { useEditing } from "./hooks/use-editing.ts";
import { useEnvNotices } from "./hooks/use-env-notices.ts";
import { useEvents } from "./hooks/use-events.ts";
import { useLook } from "./hooks/use-look.ts";
import { usePins } from "./hooks/use-pins.ts";
import { useSettings } from "./hooks/use-settings.ts";
import { useUpdate } from "./hooks/use-update.ts";
import { blurAfterMouseClick } from "./lib/blur-buttons.ts";
import { qk } from "./lib/query-keys.ts";
import { useChatPanelSync } from "./panels/chat/use-chat-panels.ts";
import { showPluginFailedToast } from "./plugins/plugin-failed-toast.tsx";
import { pluginPanelId } from "./plugins/plugin-panels.ts";
import { usePluginPanelSync } from "./plugins/use-plugin-panels.ts";
import { useHomeWidgets } from "./widgets/home-widgets.ts";

/** 设置的分类：固定的几类，加上按插件列表现拼的「插件」（插在 ABOUT 前面，见下面的 useMemo） */
const SECTIONS = [
  GENERAL_SECTION,
  LOOK_SECTION,
  ISLAND_SECTION,
  ENVIRONMENT_SECTION,
  CODEX_SECTION,
  AGY_SECTION,
  MCP_SECTION,
  PERMISSIONS_SECTION,
  ABOUT_SECTION,
];

/** 入场动画放多久之后把记号摘掉（最长那一串播完） */
const ENTER_MS = 1500;

interface AppProps {
  initial: Settings;
  savedDock: unknown;
}

/**
 * 客户端窗口的页面。颜色全部来自主题：themeVars 推出来的变量写在 <html> 上（shadcn 那一套名字），
 * 组件里只用对应的 Tailwind 类（docs/rules/07-color.md）。
 */
/**
 * 对话清单同步进动态面板表（标题实时跟进，删掉的对话面板自动收掉）。单独一个不画东西的组件：
 * 清单在对话进行中推得很密（状态、用量），放在 App 里会让整个外壳每次都跟着重画。
 */
function ChatPanelSync(): null {
  useChatPanelSync();
  return null;
}

export function App({ initial, savedDock }: AppProps) {
  const queryClient = useQueryClient();
  const { settings, patch } = useSettings(initial);
  const update = useUpdate();
  const appInfo = useAppInfo();
  const pins = usePins();
  // 开着的插件的菜单项进菜单；插件没了，它的面板收掉、固定在桌面的小窗口放回来
  usePluginPanelSync(pins);
  const rootRef = useRef<HTMLDivElement>(null);
  const controls = useRef<DockControls | undefined>(undefined);
  /** 设置对话框停在哪个分类；undefined 是没开 */
  const [settingsTab, setSettingsTab] = useState<string | undefined>(undefined);
  /** 缺权限的申请弹窗现在问的是哪一样；undefined 是没开 */
  const [needed, setNeeded] = useState<PermissionId | undefined>(undefined);
  const closeNeeded = useCallback(() => setNeeded(undefined), []);
  const lastTab = useRef(SECTIONS[0]?.id ?? "look");
  // 「插件市场」与「插件」放在「关于与更新」前面
  const pluginsSection = usePluginsSection();
  const sections = useMemo(
    () => [...SECTIONS.filter((s) => s !== ABOUT_SECTION), PLUGIN_MARKET_SECTION, pluginsSection, ABOUT_SECTION],
    [pluginsSection],
  );
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const home = useHomeWidgets();
  const { editing, setEditing } = useEditing();

  /** 面板和组件一块接一块地入场：只在窗口露面、换主题方案、恢复默认版面时播（08-motion §4） */
  const playEnter = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    root.removeAttribute("data-enter");
    void root.offsetWidth;
    root.setAttribute("data-enter", "");
    clearTimeout(enterTimer.current);
    enterTimer.current = setTimeout(() => root.removeAttribute("data-enter"), ENTER_MS);
  }, []);

  // 主题和语言；换了方案或明暗就重播入场（08-motion §4）
  const scheme = useLook(settings, playEnter);

  // 鼠标点过的按钮不留焦点：之后按个键不会凭空出现一圈焦点环（lib/blur-buttons.ts）
  useEffect(() => blurAfterMouseClick(document, document), []);

  // 窗口藏着的时候内容也藏着；一露面，面板再一块接一块地入场
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const sync = () => {
      root.style.opacity = document.visibilityState === "hidden" ? "0" : "";
      if (document.visibilityState !== "hidden") playEnter();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [playEnter]);

  const openSettings = useCallback((tab?: string) => {
    if (tab) lastTab.current = tab;
    setSettingsTab(tab ?? lastTab.current);
  }, []);

  // ⌘W 关到只剩最后一个面板：收回灵动岛（product.md 第 59 条）
  const hideClient = useAction(closeClient);
  // 「环境」里装、更新的开始和结果弹提示
  useEnvNotices();
  // 推送：设置、更新的变化写进缓存；叫界面做事的（应用菜单里的「设置…」、命令行、自查）在这里接
  // 「打开」中介（adr-022）：对话里点的、agent 的工具要开的都到这里；没有插件能处理就提示去装一个
  const openTarget = useCallback(
    (request: OpenRequest) => {
      const plugins = queryClient.getQueryData<PluginInfo[]>(qk.plugins) ?? [];
      const result = controls.current?.openTarget(request, plugins);
      // 主人自己点的才收起设置；agent 开的不打断主人正在设置里做的事
      if (result === "opened" && request.source === "user") setSettingsTab(undefined);
      if (result === "noHandler" && request.source !== "follow")
        showOpenNoHandlerToast(() => openSettings(PLUGIN_MARKET_SECTION.id));
      return result;
    },
    [queryClient, openSettings],
  );
  const stream = useEvents({
    openSettings,
    openTarget,
    closeSettings: () => setSettingsTab(undefined),
    resetDock: () => controls.current?.reset(),
    permissionNeeded: setNeeded,
    openPluginPanel: (plugin, menu) => {
      setSettingsTab(undefined);
      controls.current?.open(pluginPanelId(plugin, menu));
    },
    pluginFailed: (failed) => {
      const plugins = queryClient.getQueryData<PluginInfo[]>(qk.plugins) ?? [];
      showPluginFailedToast(failed, plugins, (target) => {
        if (target.kind === "panel") {
          setSettingsTab(undefined);
          controls.current?.open(target.panelId);
        } else {
          openSettings(target.tab);
        }
      });
    },
    closePanel: () => {
      if (settingsTab !== undefined) {
        setSettingsTab(undefined);
        return;
      }
      if (!controls.current?.closeActive()) void hideClient.run();
    },
  });

  const shell: ShellContext = {
    settings,
    patch,
    toggleMenu: () => patch({ menu: { mode: nextMenuMode(settings.menu.mode) } }),
    openSettings,
    appInfo,
    connected: stream === "open",
    registry: home.registry,
    homeLayout: home.layout,
    homeEdit: { editing, setEditing, save: home.save },
    pins,
    openTarget,
  };

  return (
    <div
      ref={rootRef}
      data-modal={settingsTab !== undefined ? "" : undefined}
      className="relative h-full text-foreground [background:var(--app-bg)]"
    >
      <Shell.Provider value={shell}>
        <ChatPanelSync />
        <TopBarBackground />
        <OpenTarget.Provider value={openTarget}>
          <DockShell settings={settings} savedDock={savedDock} patch={patch} onFresh={playEnter} controls={controls} />
        </OpenTarget.Provider>
        <TopBarButtons />
        <PermissionDialog id={needed} onClose={closeNeeded} />
        <WorkspaceGrantDialog />
        <SettingsDialog
          open={settingsTab !== undefined}
          sections={sections}
          env={{
            settings,
            patch,
            scheme,
            update,
            resetDock: () => controls.current?.reset(),
          }}
          tab={settingsTab ?? lastTab.current}
          onTab={(tab) => {
            lastTab.current = tab;
            setSettingsTab(tab);
          }}
          onClose={() => setSettingsTab(undefined)}
        />
      </Shell.Provider>
    </div>
  );
}
