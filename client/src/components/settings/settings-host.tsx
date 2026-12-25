import { useMemo } from "react";
import { isDesktop } from "../../lib/platform.ts";
import { ABOUT_SECTION } from "./about-section.tsx";
import { AGY_SECTION } from "./agent/agy-section.tsx";
import { CODEX_SECTION } from "./codex/codex-section.tsx";
import { ENVIRONMENT_SECTION } from "./environment/environment-section.tsx";
import { GENERAL_SECTION } from "./general-section.tsx";
import { ISLAND_SECTION } from "./island-section.tsx";
import { LOOK_SECTION } from "./look-section.tsx";
import { MCP_SECTION } from "./mcp/mcp-section.tsx";
import { PERMISSIONS_SECTION } from "./permissions-section.tsx";
import { PLUGIN_MARKET_SECTION } from "./plugins/plugin-market-section.tsx";
import { usePluginsSection } from "./plugins/plugins-section.tsx";
import { SERVICES_SECTION } from "./services-section.tsx";
import { SettingsDialog } from "./settings-dialog.tsx";

/**
 * 设置对话框和它的全部分类，合成一块按需加载的代码（app.tsx 第一次打开设置时才 import）。
 * 分类表、按插件列表现拼的「插件」分类、它要的 MCP 和授权数据都在这里：不开设置就不取、不订。
 * 浏览器里隐藏只在桌面客户端有意义的分类（灵动岛、macOS 系统权限，adr-024 §3）。
 */
const SECTIONS = [
  GENERAL_SECTION,
  LOOK_SECTION,
  ...(isDesktop ? [ISLAND_SECTION] : []),
  ENVIRONMENT_SECTION,
  CODEX_SECTION,
  AGY_SECTION,
  MCP_SECTION,
  SERVICES_SECTION,
  ...(isDesktop ? [PERMISSIONS_SECTION] : []),
];

type DialogProps = Parameters<typeof SettingsDialog>[0];

export default function SettingsHost(props: Omit<DialogProps, "sections">) {
  // 「插件市场」与「插件」放在「关于与更新」前面
  const pluginsSection = usePluginsSection();
  const sections = useMemo(() => [...SECTIONS, PLUGIN_MARKET_SECTION, pluginsSection, ABOUT_SECTION], [pluginsSection]);
  // tab 是空的：还没开过设置，停在第一个分类
  return <SettingsDialog {...props} sections={sections} tab={props.tab || (SECTIONS[0]?.id ?? "")} />;
}
