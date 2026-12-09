import { Blocks } from "lucide-react";
import { useMemo } from "react";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import type { McpServerView } from "../../../../server/src/contract/mcp.ts";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { pageUrl } from "../../../../server/src/contract/plugins/manifest.ts";
import { useMcp } from "../../hooks/use-mcp.ts";
import { useDesktopCards, usePlugins } from "../../hooks/use-plugins.ts";
import { useWorkspaceGrants } from "../../hooks/use-workspace-grants.ts";
import { useT } from "../../i18n/use-t.ts";
import { isDesktop } from "../../lib/platform.ts";
import type { WorkspaceGrant } from "../../lib/workspace-grants.ts";
import { PluginFrame } from "../../plugins/plugin-frame.tsx";
import { pluginIcon } from "../../plugins/plugin-icons.ts";
import { isErrored, isLive } from "../../plugins/plugin-panels.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { DiscordPanel } from "./discord-section.tsx";
import { focusMcpServer } from "./mcp/mcp-helpers.ts";
import { MCP_SECTION_ID } from "./mcp/mcp-section.tsx";
import { PluginCard } from "./plugin-card.tsx";
import { PluginFieldControl } from "./plugin-field.tsx";
import { PluginInstallControl } from "./plugin-install.tsx";
import { PluginList } from "./plugin-list.tsx";
import { PluginMcpSection } from "./plugin-mcp-section.tsx";
import { PluginPetSection } from "./plugin-pet-section.tsx";
import { STATUS_DOT } from "./plugin-status.ts";
import { PluginWorkspaceSection } from "./plugin-workspace-section.tsx";
import type { SettingItem, SettingsSection } from "./sections.ts";
import { Segmented } from "./segmented.tsx";

/**
 * 设置里的「插件」（docs/adr-009-外来插件与热安装.md §4、§5；product.md 第 69 条）：
 * 「插件」主菜单管安装、已安装列表和一键检查全部更新；
 * 每个已装插件在「插件」下单独占一个子菜单（plugin:<id>），进去只看这一个插件的状态、操作、设置项、桌面卡片和自带设置页。
 */

export const PLUGINS_SECTION_ID = "plugins";
export const pluginSectionId = (id: string) => `plugin:${id}`;

/** 插件自带的设置页：带 sandbox 的 iframe，上面标着插件名（外框由宿主画） */
function SettingsPage({ plugin }: { plugin: PluginInfo }) {
  const { t } = useT();
  const m = plugin.manifest;
  const name = t(pluginTextKey.name(m.id));
  if (!m.settings.page) return null;
  if (!isLive(plugin)) {
    return (
      <p className="m-0 text-xs text-muted-foreground">
        {t(isErrored(plugin) ? "plugins:settingsPage.error" : "plugins:settingsPage.off")}
      </p>
    );
  }
  return (
    <div className="flex h-80 flex-col overflow-hidden rounded-lg bg-background shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex h-7 shrink-0 items-center px-3 text-caption text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
        {t("plugins:frame.from", { name })}
      </div>
      <PluginFrame plugin={m.id} src={pageUrl(m, m.settings.page)} title={name} className="min-h-0 flex-1" />
    </div>
  );
}

/** 一张桌面卡片开着没有，以及小卡片 / 大窗口切换（adr-010 §5、product.md 第 70 条）。插件没开着时不能开 */
function DesktopCardToggle({ plugin, card }: { plugin: PluginInfo; card: string }) {
  const { t } = useT();
  const cards = useDesktopCards();
  const id = plugin.manifest.id;
  const entry = plugin.manifest.desktop.find((d) => d.id === card);
  const key = `${id}.${card}`;
  const on = cards.open.includes(key);
  const expanded = cards.expanded.includes(key);
  const title = t(pluginTextKey.desktop(id, card));
  const live = isLive(plugin);
  return (
    <div className="flex items-center gap-3">
      {entry?.expanded && live ? (
        <Segmented<"compact" | "expanded">
          label={t("plugins:desktop.sizeLabel", { name: title })}
          value={expanded ? "expanded" : "compact"}
          options={[
            { value: "compact", label: t("plugins:desktop.sizeCompact") },
            { value: "expanded", label: t("plugins:desktop.sizeExpanded") },
          ]}
          onChange={(mode) => cards.setExpanded(id, card, mode === "expanded")}
        />
      ) : null}
      <Switch
        aria-label={t("plugins:desktop.toggle", { name: title })}
        checked={on}
        disabled={!live}
        onCheckedChange={(next) => cards.set(id, card, next)}
      />
    </div>
  );
}

/** 单个插件的子菜单页：状态操作卡 + 工作区授权 + 插件设置 + MCP 列表 + 桌面卡片 + 自带设置页 */
function pluginSubSection(
  plugin: PluginInfo,
  mcpServers: readonly McpServerView[],
  workspaceGrants: readonly WorkspaceGrant[],
): SettingsSection {
  const m = plugin.manifest;
  const Icon = pluginIcon(m.menu[0]?.icon ?? "puzzle");
  const nameKey = pluginTextKey.name(m.id);
  const hasWorkspace =
    Boolean(m.permissions.workspace?.files || m.permissions.workspace?.git) || workspaceGrants.length > 0;
  const items: SettingItem[] = [
    {
      id: `plugin.${m.id}`,
      name: nameKey,
      note: pluginTextKey.description(m.id),
      bare: true,
      control: () => <PluginCard plugin={plugin} />,
    },
  ];
  if (hasWorkspace) {
    items.push({
      id: `plugin.${m.id}.workspace`,
      name: "plugins:workspace.settings.title",
      note: "plugins:workspace.settings.note",
      noteParams: { name: m.name },
      searchExtra: nameKey,
      group: "plugins:groups.workspace",
      bare: true,
      control: () => <PluginWorkspaceSection plugin={plugin} grants={workspaceGrants} />,
    });
  }
  for (const field of m.settings.fields) {
    items.push({
      id: `plugin.${m.id}.field.${field.key}`,
      name: pluginTextKey.field(m.id, field.key),
      searchExtra: nameKey,
      group: "plugins:groups.settings",
      control: () => <PluginFieldControl plugin={m.id} field={field} />,
    });
  }
  // 桌面卡片只在客户端有意义（adr-024 §3）
  if (isDesktop) {
    for (const d of m.desktop) {
      items.push({
        id: `plugin.${m.id}.desktop.${d.id}`,
        name: pluginTextKey.desktop(m.id, d.id),
        note: "plugins:desktop.note",
        noteParams: { name: m.name },
        searchExtra: nameKey,
        group: "plugins:groups.desktop",
        control: () => <DesktopCardToggle plugin={plugin} card={d.id} />,
      });
    }
  }
  if (m.settings.page) {
    items.push({
      id: `plugin.${m.id}.page`,
      name: "plugins:settingsPage.name",
      searchExtra: nameKey,
      group: "plugins:groups.page",
      block: true,
      control: () => <SettingsPage plugin={plugin} />,
    });
  }
  if (mcpServers.length > 0) {
    items.push({
      id: `plugin.${m.id}.mcp`,
      name: "plugins:mcp.title",
      note: "plugins:mcp.note",
      searchExtra: nameKey,
      group: "plugins:groups.mcp",
      bare: true,
      control: (env) => (
        <PluginMcpSection
          servers={mcpServers}
          onOpenMcp={(serverId) => {
            if (serverId) focusMcpServer(serverId);
            env.openTab?.(MCP_SECTION_ID);
          }}
        />
      ),
    });
  }
  // 凡声明了 pet 权限的插件，在插件子菜单内自动挂载「灵动岛宠物联动」总开关与分项开关（product.md 第 79 条）；浏览器里不显示
  if (isDesktop && m.permissions.pet) {
    items.push({
      id: `plugin.${m.id}.pet`,
      name: "plugins:pet.title",
      searchExtra: nameKey,
      group: "plugins:groups.pet",
      bare: true,
      control: (env) => <PluginPetSection plugin={plugin} globalPetOn={env.settings.island.pet} />,
    });
  }
  // 凡声明了 media 权限的插件（音乐/歌词类），在插件子菜单内挂载 Discord「正在收听」同步面板（product.md 第 71 条）
  if (m.permissions.media) {
    items.push({
      id: `plugin.${m.id}.discord`,
      name: "settings:section.discord",
      note: "settings:discord.subtitle",
      searchExtra: nameKey,
      group: "settings:section.discord",
      bare: true,
      control: () => <DiscordPanel />,
    });
  }
  if (
    m.settings.fields.length === 0 &&
    (!isDesktop || m.desktop.length === 0) &&
    !m.settings.page &&
    !hasWorkspace &&
    mcpServers.length === 0 &&
    !m.permissions.media &&
    (!isDesktop || !m.permissions.pet)
  ) {
    items.push({
      id: `plugin.${m.id}.none`,
      name: "plugins:noSettings.name",
      note: "plugins:noSettings.note",
      control: () => null,
    });
  }
  return {
    id: pluginSectionId(m.id),
    title: nameKey,
    subtitle: pluginTextKey.description(m.id),
    icon: <Icon />,
    badge: <i aria-hidden className={cn("ml-auto size-1.5 shrink-0 rounded-full", STATUS_DOT[plugin.status])} />,
    items,
  };
}

const INSTALL_ITEM: SettingItem = {
  id: "plugin.install",
  name: "plugins:install.name",
  note: "plugins:install.note",
  block: true,
  control: () => <PluginInstallControl />,
};

/** 还没装插件时的空状态：圆底图标加一行说明，告诉主人这里以后会有什么 */
const EMPTY_ITEM: SettingItem = {
  id: "plugin.empty",
  name: "plugins:empty.name",
  note: "plugins:empty.note",
  block: true,
  control: () => (
    <div className="grid place-items-center py-6" aria-hidden>
      <span className="grid size-12 place-items-center rounded-full bg-secondary text-muted-foreground">
        <Blocks className="size-5" />
      </span>
    </div>
  ),
};

/** 「插件」主分类 + 每个已装插件的独立子菜单：插件列表或 MCP 列表变了就重新拼 */
export function usePluginsSection(): SettingsSection {
  const { plugins } = usePlugins();
  const { view: mcpView } = useMcp();
  const { grants: workspaceGrants } = useWorkspaceGrants();
  return useMemo(() => {
    const servers = mcpView?.servers ?? [];
    const installedItem: SettingItem = {
      id: "plugin.list",
      name: "plugins:installed.group",
      note: "plugins:installed.note",
      bare: true,
      control: (env) => <PluginList plugins={plugins} onOpen={(id) => env.openTab?.(pluginSectionId(id))} />,
    };
    return {
      id: PLUGINS_SECTION_ID,
      title: "plugins:section",
      icon: <Blocks />,
      badge:
        plugins.length > 0 ? (
          <span className="ml-auto rounded-full bg-secondary px-1.5 py-0.5 font-mono text-2xs leading-none text-muted-foreground tabular-nums">
            {plugins.length}
          </span>
        ) : undefined,
      items: [INSTALL_ITEM, plugins.length > 0 ? installedItem : EMPTY_ITEM],
      children: plugins.map((plugin) =>
        pluginSubSection(
          plugin,
          servers.filter((s) => s.source.kind === "plugin" && s.source.plugin === plugin.manifest.id),
          workspaceGrants.filter((g) => g.plugin === plugin.manifest.id),
        ),
      ),
    };
  }, [plugins, mcpView, workspaceGrants]);
}
