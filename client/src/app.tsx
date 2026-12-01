import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readUiCommand } from "../../server/src/contract/ipc-checks.ts";
import type { Settings } from "../../server/src/contract/settings.ts";
import { resolveTheme, type Scheme } from "../../server/src/contract/theme/themes.ts";
import { ABOUT_SECTION } from "./components/settings/about-section.tsx";
import { LOOK_SECTION } from "./components/settings/look-section.tsx";
import { SettingsDialog } from "./components/settings/settings-dialog.tsx";
import { type DockControls, DockShell } from "./components/shell/dock.tsx";
import { nextMenuMode } from "./components/shell/menu.ts";
import { Shell, type ShellContext } from "./components/shell/shell-context.ts";
import { TopBarBackground, TopBarButtons } from "./components/shell/top-bar.tsx";
import { useAppInfo } from "./hooks/use-app-info.ts";
import { useSettings } from "./hooks/use-settings.ts";
import { useUpdate } from "./hooks/use-update.ts";
import { resolveLocale } from "./i18n/language.ts";
import { themeVars } from "./lib/theme-vars.ts";
import { HOME_GRID } from "./panels/home/grid.ts";
import { DEMO_LAYOUT, registerDemoWidgets } from "./widgets/demo-widgets.ts";
import { WidgetRegistry } from "./widgets/registry.ts";

const SECTIONS = [LOOK_SECTION, ABOUT_SECTION];

/** 入场动画放多久之后把记号摘掉（最长那一串播完） */
const ENTER_MS = 1500;

const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * 现在实际是深是浅：明暗交给了系统的 nativeTheme（主进程），页面里的 prefers-color-scheme 就是它的结果，
 * 选「跟随系统」时也自动跟着 macOS 变。
 */
function useScheme(): Scheme {
  const [dark, setDark] = useState(() => window.matchMedia(DARK_QUERY).matches);
  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const sync = () => setDark(query.matches);
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
  return dark ? "dark" : "light";
}

interface AppProps {
  initial: Settings;
  savedDock: unknown;
}

/**
 * 客户端窗口的页面。颜色全部来自主题：themeVars 推出来的变量写在 <html> 上（shadcn 那一套名字），
 * 组件里只用对应的 Tailwind 类（docs/rules/07-color.md）。
 */
export function App({ initial, savedDock }: AppProps) {
  const { i18n } = useTranslation();
  const { settings, patch } = useSettings(initial);
  const update = useUpdate();
  const appInfo = useAppInfo();
  const scheme = useScheme();
  const rootRef = useRef<HTMLDivElement>(null);
  const controls = useRef<DockControls | undefined>(undefined);
  /** 设置对话框停在哪个分类；undefined 是没开 */
  const [settingsTab, setSettingsTab] = useState<string | undefined>(undefined);
  const lastTab = useRef(SECTIONS[0]?.id ?? "look");
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const registry = useMemo(() => {
    const r = new WidgetRegistry(HOME_GRID);
    registerDemoWidgets(r);
    return r;
  }, []);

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

  // 主题：方案 × 明暗 → 变量写到 <html> 上；深色再挂上 .dark（shadcn 的深色变体认它）
  const palette = settings.appearance.palette;
  const lastLook = useRef(`${palette}/${scheme}`);
  useLayoutEffect(() => {
    const html = document.documentElement;
    const theme = resolveTheme(palette, scheme, settings.custom);
    for (const [name, value] of Object.entries(themeVars(theme))) html.style.setProperty(name, value);
    html.classList.toggle("dark", scheme === "dark");
    // 换了方案或明暗才重播入场；拖着调自定义颜色时不播，不然每动一下都在抖
    const look = `${palette}/${scheme}`;
    if (lastLook.current !== look) {
      lastLook.current = look;
      playEnter();
    }
  }, [palette, scheme, settings.custom, playEnter]);

  // 语言：跟随系统时看系统的语言
  useEffect(() => {
    void i18n.changeLanguage(resolveLocale(settings.language, navigator.language));
  }, [settings.language, i18n]);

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

  // 主进程叫做的事：应用菜单里的「设置…」（⌘,）、自查脚本
  useEffect(
    () =>
      window.deskmate.onCommand((raw) => {
        const command = readUiCommand(raw);
        if (!command) return;
        if (command.type === "open-settings") openSettings(command.tab);
        else if (command.type === "close-settings") setSettingsTab(undefined);
        else controls.current?.reset();
      }),
    [openSettings],
  );

  const shell: ShellContext = {
    settings,
    patch,
    toggleMenu: () => patch({ menu: { mode: nextMenuMode(settings.menu.mode) } }),
    openSettings,
    appInfo,
    registry,
    homeLayout: DEMO_LAYOUT,
  };

  return (
    <div
      ref={rootRef}
      data-modal={settingsTab !== undefined ? "" : undefined}
      className="relative h-full text-foreground [background:var(--app-bg)]"
    >
      <Shell.Provider value={shell}>
        <TopBarBackground />
        <DockShell settings={settings} savedDock={savedDock} patch={patch} onFresh={playEnter} controls={controls} />
        <TopBarButtons />
        <SettingsDialog
          open={settingsTab !== undefined}
          sections={SECTIONS}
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
