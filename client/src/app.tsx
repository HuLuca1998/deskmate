import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { OpenRequest } from "../../server/src/contract/open.ts";
import type { PermissionId } from "../../server/src/contract/permissions.ts";
import type { PluginInfo } from "../../server/src/contract/plugins/info.ts";
import type { Settings } from "../../server/src/contract/settings.ts";
import { closeClient } from "./api/island.ts";
import { openTargetElsewhere } from "./api/ui.ts";
import { ErrorBoundary } from "./components/errors/error-boundary.tsx";
import { PermissionDialog } from "./components/permissions/permission-dialog.tsx";
import { MARKET_TAB } from "./components/settings/sections.ts";
import { type DockControls, DockShell } from "./components/shell/dock.tsx";
import { nextMenuMode } from "./components/shell/menu.ts";
import { showOpenNoHandlerToast } from "./components/shell/open-no-handler-toast.tsx";
import { OpenPanel, OpenTarget, Shell, type ShellContext } from "./components/shell/shell-context.ts";
import { TopBarBackground, TopBarButtons } from "./components/shell/top-bar.tsx";
import { useAction } from "./hooks/use-action.ts";
import { useAppInfo } from "./hooks/use-app-info.ts";
import { useEditing } from "./hooks/use-editing.ts";
import { useEnvNotices } from "./hooks/use-env-notices.ts";
import { useEvents } from "./hooks/use-events.ts";
import { useLook } from "./hooks/use-look.ts";
import { useOfflineNotice } from "./hooks/use-offline-notice.ts";
import { usePins } from "./hooks/use-pins.ts";
import { useSettings } from "./hooks/use-settings.ts";
import { useUpdate } from "./hooks/use-update.ts";
import { useT } from "./i18n/use-t.ts";
import { blurAfterMouseClick } from "./lib/blur-buttons.ts";
import { inClient, isDesktop } from "./lib/platform.ts";
import { qk } from "./lib/query-keys.ts";
import { topOverlay } from "./lib/top-overlay.ts";
import { useChatPanelSync } from "./panels/chat/use-chat-panels.ts";
import { showPluginFailedToast } from "./plugins/plugin-failed-toast.tsx";
import { openerPanel } from "./plugins/plugin-panels.ts";
import { usePluginPanelSync } from "./plugins/use-plugin-panels.ts";
import { useHomeWidgets } from "./widgets/home-widgets.ts";

/** 设置对话框连同十来个分类页：第一次打开设置时才加载，不占首屏 */
const loadSettingsHost = () => lazy(() => import("./components/settings/settings-host.tsx"));

/**
 * 设置的代码是用到才加载的。网页端连接断着时加载不到，以前这个错一路冒到根上，整个界面变成「界面出错了」——
 * 明明只是设置打不开。接住它：说一声、把设置关掉，下次点开再重新加载。
 */
function SettingsLoadFailed({ onGiveUp }: { onGiveUp(): void }) {
  const { t } = useT();
  useEffect(() => {
    toast.error(t("shell:settingsLoadFailed"), { id: "deskmate-settings-load" });
    onGiveUp();
  }, [t, onGiveUp]);
  return null;
}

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
  /** 上次停在哪个分类；"" 是还没开过，由对话框自己落到第一个分类 */
  const lastTab = useRef("");
  /** 设置开过没有：开过才挂上对话框（它是按需加载的），之后留着，关闭的退场动画才播得完 */
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  /** 设置的懒加载组件：加载失败过就换一个新的，下次点开重新去取（React.lazy 会记住失败） */
  const [SettingsHost, setSettingsHost] = useState(loadSettingsHost);
  const dropSettings = useCallback(() => {
    setSettingsTab(undefined);
    setSettingsLoaded(false);
    setSettingsHost(loadSettingsHost);
  }, []);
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
    setSettingsLoaded(true);
    setSettingsTab(tab ?? lastTab.current);
  }, []);

  // ⌘W 关到只剩最后一个面板：收回灵动岛（product.md 第 59 条）
  const hideClient = useAction(closeClient);
  const handleClosePanel = useCallback(() => {
    if (settingsTab !== undefined) {
      setSettingsTab(undefined);
      return;
    }
    // 别的对话框、菜单开着（新建角色、确认框、选文件夹……）：⌘W 关的是它，不是背后那一栏。
    // 以前只认「设置」：别的对话框开着时按 ⌘W，背后的面板没了，甚至整个客户端收回了岛，对话框里填的也跟着丢
    const top = topOverlay(document);
    if (top) {
      top.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }),
      );
      return;
    }
    if (!controls.current?.closeActive() && isDesktop) void hideClient.run();
  }, [hideClient, settingsTab]);

  // Electron 里 ⌘W 由应用菜单发 ui.closePanel；浏览器 / 客户端壳预览里直接监听 ⌘W（若浏览器未拦截）
  useEffect(() => {
    if (inClient) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (event.code !== "KeyW" && event.key.toLowerCase() !== "w") return;
      event.preventDefault();
      handleClosePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleClosePanel]);
  // 「环境」里装、更新的开始和结果弹提示
  useEnvNotices();
  // 推送：设置、更新的变化写进缓存；叫界面做事的（应用菜单里的「设置…」、命令行、自查）在这里接
  // 「打开」中介（adr-022）：对话里点的、agent 的工具要开的都到这里；没有插件能处理就提示去装一个
  const openTarget = useCallback(
    (request: OpenRequest, fromPush = false) => {
      const plugins = queryClient.getQueryData<PluginInfo[]>(qk.plugins) ?? [];
      // 该开的面板固定在桌面上：在那个小窗口里开（product.md 第 108 条），这个窗口不动。
      // 这里发起的转给所有窗口，小窗口自己接；推送来的它已经收到了，不再转（不然转个没完）
      const panel = openerPanel(plugins, request.target);
      if (panel && (queryClient.getQueryData<string[]>(qk.pins) ?? []).includes(panel)) {
        if (!fromPush) void openTargetElsewhere(request).catch(() => {});
        return "pinned" as const;
      }
      const result = controls.current?.openTarget(request, plugins);
      // 主人自己点的才收起设置；agent 开的不打断主人正在设置里做的事
      if (result === "opened" && request.source === "user") setSettingsTab(undefined);
      if (result === "noHandler" && request.source !== "follow") showOpenNoHandlerToast(() => openSettings(MARKET_TAB));
      return result;
    },
    [queryClient, openSettings],
  );
  const stream = useEvents({
    openSettings,
    openTarget: (request) => void openTarget(request, true),
    closeSettings: () => setSettingsTab(undefined),
    resetDock: () => controls.current?.reset(),
    permissionNeeded: setNeeded,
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
    closePanel: handleClosePanel,
  });

  useOfflineNotice(stream);

  const openPanel = useCallback((id: string) => {
    setSettingsTab(undefined);
    controls.current?.open(id);
  }, []);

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
    openPanel,
  };

  return (
    <div
      ref={rootRef}
      data-modal={settingsTab !== undefined ? "" : undefined}
      className="relative h-full text-foreground [background:var(--app-bg)]"
    >
      <Shell.Provider value={shell}>
        <ChatPanelSync />
        <OpenPanel.Provider value={openPanel}>
          <OpenTarget.Provider value={openTarget}>
            <TopBarBackground />
            <DockShell
              settings={settings}
              savedDock={savedDock}
              patch={patch}
              onFresh={playEnter}
              controls={controls}
            />
            <TopBarButtons />
          </OpenTarget.Provider>
        </OpenPanel.Provider>
        <PermissionDialog id={needed} onClose={closeNeeded} />
        {settingsLoaded ? (
          <ErrorBoundary
            scope="settings"
            resetKeys={[SettingsHost]}
            fallback={<SettingsLoadFailed onGiveUp={dropSettings} />}
          >
            <Suspense fallback={null}>
              <SettingsHost
                open={settingsTab !== undefined}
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
            </Suspense>
          </ErrorBoundary>
        ) : null}
      </Shell.Provider>
    </div>
  );
}
