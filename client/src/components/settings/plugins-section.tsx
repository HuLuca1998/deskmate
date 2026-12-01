import { Blocks } from "lucide-react";
import { useMemo } from "react";
import { Switch } from "@/components/ui/switch";
import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import { pageUrl } from "../../../../server/src/contract/plugins/manifest.ts";
import { useDesktopCards, usePlugins } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { PluginFrame } from "../../plugins/plugin-frame.tsx";
import { isLive } from "../../plugins/plugin-panels.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { PluginCard } from "./plugin-card.tsx";
import { PluginFieldControl } from "./plugin-field.tsx";
import { PluginInstallControl } from "./plugin-install.tsx";
import type { SettingItem, SettingsSection } from "./sections.ts";

/**
 * 设置里的「插件」（docs/adr-009-外来插件与热安装.md §4、§5）：从地址安装；每个已装的插件一块——
 * 名字、版本、来源、提交号、状态，开关、更新、卸载，下面是它清单里的设置项（按种类自动生成控件）、桌面卡片的开关，
 * 有自带设置页的再嵌一块它的页面。插件随时会装、卸，所以这一类是按插件列表现拼的（app.tsx 里接进分类表）。
 */

export const PLUGINS_SECTION_ID = "plugins";

/** 插件自带的设置页：带 sandbox 的 iframe，上面标着插件名（外框由宿主画） */
function SettingsPage({ plugin }: { plugin: PluginInfo }) {
  const { t } = useT();
  const m = plugin.manifest;
  const name = t(pluginTextKey.name(m.id));
  if (!m.settings.page) return null;
  if (!isLive(plugin)) {
    return <p className="m-0 text-xs text-muted-foreground">{t("plugins:settingsPage.off")}</p>;
  }
  return (
    <div className="flex h-80 flex-col overflow-hidden rounded-lg bg-background shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex h-7 shrink-0 items-center px-3 text-[11px] text-muted-foreground shadow-[inset_0_-1px_0_var(--border)]">
        {t("plugins:frame.from", { name })}
      </div>
      <PluginFrame plugin={m.id} src={pageUrl(m, m.settings.page)} title={name} className="min-h-0 flex-1" />
    </div>
  );
}

/** 一张桌面卡片开着没有：开就是在桌面上开一个透明的小窗口（adr-010 §5），关就收掉。插件没开着时不能开 */
function DesktopCardToggle({ plugin, card }: { plugin: PluginInfo; card: string }) {
  const { t } = useT();
  const cards = useDesktopCards();
  const id = plugin.manifest.id;
  const on = cards.open.includes(`${id}.${card}`);
  return (
    <Switch
      aria-label={t("plugins:desktop.toggle", { name: t(pluginTextKey.desktop(id, card)) })}
      checked={on}
      disabled={!isLive(plugin)}
      onCheckedChange={(next) => cards.set(id, card, next)}
    />
  );
}

/** 一个插件在设置里的几行：抬头（PluginCard）、每个设置项、每张桌面卡片、自带的设置页 */
function pluginItems(plugin: PluginInfo): SettingItem[] {
  const m = plugin.manifest;
  const items: SettingItem[] = [
    {
      id: `plugin.${m.id}`,
      name: pluginTextKey.name(m.id),
      note: pluginTextKey.description(m.id),
      block: true,
      control: () => <PluginCard plugin={plugin} />,
    },
  ];
  for (const field of m.settings.fields) {
    items.push({
      id: `plugin.${m.id}.field.${field.key}`,
      name: pluginTextKey.field(m.id, field.key),
      note: "plugins:field.note",
      noteParams: { name: m.name },
      control: () => <PluginFieldControl plugin={m.id} field={field} />,
    });
  }
  for (const d of m.desktop) {
    items.push({
      id: `plugin.${m.id}.desktop.${d.id}`,
      name: pluginTextKey.desktop(m.id, d.id),
      note: "plugins:desktop.note",
      noteParams: { name: m.name },
      control: () => <DesktopCardToggle plugin={plugin} card={d.id} />,
    });
  }
  if (m.settings.page) {
    items.push({
      id: `plugin.${m.id}.page`,
      name: "plugins:settingsPage.name",
      note: "plugins:field.note",
      noteParams: { name: m.name },
      block: true,
      control: () => <SettingsPage plugin={plugin} />,
    });
  }
  return items;
}

const INSTALL_ITEM: SettingItem = {
  id: "plugin.install",
  name: "plugins:install.name",
  note: "plugins:install.note",
  block: true,
  control: () => <PluginInstallControl />,
};

/**
 * 还没装插件时的空状态（Fable 5.2 第二轮审查：原来下面是一片空白）：圆底图标加一行说明，
 * 告诉主人这里以后会有什么
 */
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

/** 「插件」这一类：插件列表变了就重新拼 */
export function usePluginsSection(): SettingsSection {
  const { plugins } = usePlugins();
  return useMemo(
    () => ({
      id: PLUGINS_SECTION_ID,
      title: "plugins:section",
      icon: <Blocks />,
      items: [INSTALL_ITEM, ...(plugins.length ? plugins.flatMap(pluginItems) : [EMPTY_ITEM])],
    }),
    [plugins],
  );
}
