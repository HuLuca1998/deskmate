import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { readUiCommand } from "../../server/src/contract/ipc-checks.ts";
import type { Settings } from "../../server/src/contract/settings.ts";
import { resolveTheme } from "../../server/src/contract/theme/themes.ts";
import { IconButton } from "./components/icons/icons.tsx";
import { ABOUT_SECTION } from "./components/settings/about-section.tsx";
import { LOOK_SECTION } from "./components/settings/look-section.tsx";
import { SettingsDialog } from "./components/settings/settings-dialog.tsx";
import { type DockControls, DockShell } from "./components/shell/dock.tsx";
import { nextMenuMode } from "./components/shell/menu.ts";
import { Shell, type ShellContext } from "./components/shell/shell-context.ts";
import { useSettings } from "./hooks/use-settings.ts";
import { useUpdate } from "./hooks/use-update.ts";
import { themeVars } from "./lib/theme-vars.ts";
import { HOME_GRID } from "./panels/home/grid.ts";
import {
  DEMO_LAYOUT,
  registerDemoWidgets,
} from "./widgets/demo/demo-widgets.ts";
import { WidgetRegistry } from "./widgets/registry.ts";

const SECTIONS = [LOOK_SECTION, ABOUT_SECTION];

/** 入场动画放多久之后把记号摘掉（最长那一串播完） */
const ENTER_MS = 1500;

interface AppProps {
  initial: Settings;
  savedDock: unknown;
}

/**
 * 客户端窗口的页面。颜色全部来自主题：themeVars 推出来的 --h-* 变量写在 .app 上，
 * 样式里只用这些变量（docs/rules/07-color.md）。
 */
export function App({ initial, savedDock }: AppProps) {
  const { settings, patch } = useSettings(initial);
  const update = useUpdate();
  const appRef = useRef<HTMLDivElement>(null);
  const controls = useRef<DockControls | undefined>(undefined);
  /** 设置对话框停在哪个分类；undefined 是没开 */
  const [settingsTab, setSettingsTab] = useState<string | undefined>(undefined);
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const registry = useMemo(() => {
    const r = new WidgetRegistry(HOME_GRID);
    registerDemoWidgets(r);
    return r;
  }, []);

  /** 面板和组件一块接一块地入场：只在窗口露面、换主题、恢复默认版面时播 */
  const playEnter = useCallback(() => {
    const app = appRef.current;
    if (!app) return;
    app.classList.remove("enter");
    void app.offsetWidth;
    app.classList.add("enter");
    clearTimeout(enterTimer.current);
    enterTimer.current = setTimeout(
      () => app.classList.remove("enter"),
      ENTER_MS,
    );
  }, []);

  const lastTheme = useRef(settings.theme);
  useLayoutEffect(() => {
    const app = appRef.current;
    if (!app) return;
    const theme = resolveTheme(settings.theme, settings.custom);
    for (const [name, value] of Object.entries(themeVars(theme))) {
      app.style.setProperty(name, value);
    }
    // 换了一个主题才重播入场；拖着调自定义主题的颜色时不播，不然每动一下都在抖
    if (lastTheme.current !== settings.theme) {
      lastTheme.current = settings.theme;
      playEnter();
    }
  }, [settings.theme, settings.custom, playEnter]);

  // 窗口藏着的时候内容也藏着；一露面，面板再一块接一块地入场
  useEffect(() => {
    const app = appRef.current;
    if (!app) return;
    const sync = () => {
      if (document.visibilityState === "hidden") {
        app.classList.add("away");
        return;
      }
      app.classList.remove("away");
      playEnter();
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, [playEnter]);

  // 主进程叫做的事：应用菜单里的「设置…」（⌘,）、自查脚本
  useEffect(
    () =>
      window.deskmate.onCommand((raw) => {
        const command = readUiCommand(raw);
        if (!command) return;
        if (command.type === "open-settings") {
          setSettingsTab(command.tab ?? SECTIONS[0]?.id ?? "look");
        } else if (command.type === "close-settings") setSettingsTab(undefined);
        else controls.current?.reset();
      }),
    [],
  );

  const shell: ShellContext = {
    menuMode: settings.menu.mode,
    toggleMenu: () =>
      patch({ menu: { mode: nextMenuMode(settings.menu.mode) } }),
    openSettings: () =>
      setSettingsTab((tab) => tab ?? SECTIONS[0]?.id ?? "look"),
    registry,
    homeLayout: DEMO_LAYOUT,
  };

  const modal = settingsTab !== undefined;
  return (
    <div
      ref={appRef}
      className={modal ? "app modal" : "app"}
      data-menu={settings.menu.mode}
    >
      {/* 顶部栏：一整条横贯窗口，在版面后面；最左边的按钮固定不动（product.md 第 56 条），见下面 */}
      <div className="topbar-bg" />
      <Shell.Provider value={shell}>
        <DockShell
          settings={settings}
          savedDock={savedDock}
          patch={patch}
          onFresh={playEnter}
          controls={controls}
        />
      </Shell.Provider>
      {/* 固定按钮要排在版面后面：拖窗口的区域按页面里的先后算，后面的盖前面的。
          排在前面的话，菜单变窄后伸到它底下的页签栏（可拖窗口）会把它盖掉，点了没反应 */}
      <div className="topbar-fixed">
        <IconButton
          icon="sidebar"
          className="tb-btn"
          label="切换菜单：图标加文字、只有图标、隐藏"
          onClick={shell.toggleMenu}
        />
      </div>
      {modal ? (
        <SettingsDialog
          sections={SECTIONS}
          env={{
            settings,
            patch,
            resetDock: () => controls.current?.reset(),
            update,
          }}
          tab={settingsTab}
          onTab={setSettingsTab}
          onClose={() => setSettingsTab(undefined)}
        />
      ) : null}
    </div>
  );
}
