import {
  MENU_WIDTH,
  type MenuMode,
} from "../../../../server/src/contract/settings.ts";
import {
  CUSTOM_BASES,
  CUSTOM_ID,
  RADIUS_RANGE,
  resolveTheme,
  THEMES,
  type Theme,
} from "../../../../server/src/contract/theme/themes.ts";
import { IconButton } from "../icons/icons.tsx";
import { ColorField, RangeField, Segmented } from "./controls.tsx";
import type { SettingItem, SettingsEnv, SettingsSection } from "./sections.ts";

/** 一张主题小样：窗口底、两块面板、一块组件、一道强调色。颜色就是那个主题自己的数据 */
function ThemeCard(props: { theme: Theme; selected: boolean; onPick(): void }) {
  const { theme } = props;
  return (
    <button
      type="button"
      className={props.selected ? "theme-card selected" : "theme-card"}
      aria-pressed={props.selected}
      onClick={props.onPick}
    >
      <span className="theme-demo" style={{ background: theme.bg }}>
        <i style={{ background: theme.panel }} />
        <i style={{ background: theme.panel }}>
          <u style={{ background: theme.tile }} />
          <u style={{ background: theme.accent }} />
        </i>
      </span>
      <span className="theme-name">{theme.name}</span>
    </button>
  );
}

const isCustom = (env: SettingsEnv) => env.settings.theme === CUSTOM_ID;
const custom = (env: SettingsEnv) => env.settings.custom;
const setCustom = (env: SettingsEnv, patch: Record<string, unknown>) =>
  env.patch({ custom: patch });

const MENU_OPTIONS = [
  { value: "full", icon: "menuFull", label: "图标加文字" },
  { value: "icons", icon: "menuIcons", label: "只有图标" },
  { value: "hidden", icon: "menuHidden", label: "隐藏" },
] as const;

const ITEMS: SettingItem[] = [
  {
    id: "theme",
    name: "主题",
    note: "选一套配色；最后一个是自定义，选中后可以自己调。",
    block: true,
    control: (env) => (
      <div className="theme-grid">
        {[...THEMES, resolveTheme(CUSTOM_ID, env.settings.custom)].map(
          (theme) => (
            <ThemeCard
              key={theme.id}
              theme={theme}
              selected={env.settings.theme === theme.id}
              onPick={() => env.patch({ theme: theme.id })}
            />
          ),
        )}
      </div>
    ),
  },
  {
    id: "custom-scheme",
    name: "深色还是浅色",
    note: "自定义主题：决定文字和分隔线用亮的还是暗的；换了之后窗口底和面板底也换成相配的一套。",
    visible: isCustom,
    control: (env) => (
      <Segmented
        label="深色还是浅色"
        value={custom(env).scheme}
        options={[
          { value: "dark", icon: "moon", label: "深色" },
          { value: "light", icon: "sun", label: "浅色" },
        ]}
        onChange={(scheme) =>
          setCustom(env, { scheme, ...CUSTOM_BASES[scheme] })
        }
      />
    ),
  },
  {
    id: "custom-accent",
    name: "强调色",
    note: "自定义主题：选中、进度和主要动作的颜色。",
    visible: isCustom,
    control: (env) => (
      <ColorField
        label="强调色"
        value={custom(env).accent}
        onChange={(accent) => setCustom(env, { accent })}
      />
    ),
  },
  {
    id: "custom-bg",
    name: "窗口底色",
    note: "自定义主题：面板之间的缝里透出来的颜色。",
    visible: isCustom,
    control: (env) => (
      <ColorField
        label="窗口底色"
        value={custom(env).bg}
        onChange={(bg) => setCustom(env, { bg })}
      />
    ),
  },
  {
    id: "custom-panel",
    name: "面板底色",
    note: "自定义主题：每个面板自己的颜色。",
    visible: isCustom,
    control: (env) => (
      <ColorField
        label="面板底色"
        value={custom(env).panel}
        onChange={(panel) => setCustom(env, { panel })}
      />
    ),
  },
  {
    id: "custom-radius",
    name: "圆角",
    note: "自定义主题：面板和组件的角有多圆。",
    visible: isCustom,
    control: (env) => (
      <RangeField
        label="圆角"
        value={custom(env).radius}
        min={RADIUS_RANGE.min}
        max={RADIUS_RANGE.max}
        onChange={(radius) => setCustom(env, { radius })}
      />
    ),
  },
  {
    id: "menu",
    name: "菜单",
    note: `三档：图标加文字、只有图标、隐藏。窗口左上角的按钮也能轮着切换；图标加文字那一档可以拖宽，最宽占窗口的 20%（至少 ${MENU_WIDTH.min}）。`,
    control: (env) => (
      <Segmented<MenuMode>
        label="菜单"
        value={env.settings.menu.mode}
        options={MENU_OPTIONS}
        onChange={(mode) => env.patch({ menu: { mode } })}
      />
    ),
  },
  {
    id: "reset-dock",
    name: "恢复默认版面",
    note: "把所有面板摆回刚装好时的样子。",
    control: (env) => (
      <IconButton icon="reset" label="恢复默认版面" onClick={env.resetDock} />
    ),
  },
];

export const LOOK_SECTION: SettingsSection = {
  id: "look",
  title: "外观",
  icon: "look",
  items: ITEMS,
};
