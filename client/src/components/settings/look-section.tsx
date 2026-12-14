import { Monitor, Moon, Palette, PanelLeft, PanelLeftClose, PanelLeftOpen, RotateCcw, Sun } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { cn } from "@/lib/utils";
import {
  type ColorMode,
  LANGUAGES,
  type Language,
  MENU_WIDTH,
  type MenuMode,
} from "../../../../server/src/contract/settings.ts";
import { mixOklch } from "../../../../server/src/contract/theme/color.ts";
import {
  CUSTOM_ID,
  PALETTES,
  RADIUS_RANGE,
  resolveTheme,
  type Theme,
} from "../../../../server/src/contract/theme/themes.ts";
import { i18n } from "../../i18n/index.ts";
import { useT } from "../../i18n/use-t.ts";
import { Tip } from "../tooltip.tsx";
import type { SettingItem, SettingsEnv, SettingsSection } from "./sections.ts";
import { Segmented } from "./segmented.tsx";

/** 一张方案小样：窗口底(L0)、工具/侧栏(L1)、主面板(L2)、组件卡片(L3)与强调色，直映真实层次 */
function PaletteCard({ theme, selected, onPick }: { theme: Theme; selected: boolean; onPick(): void }) {
  const { t } = useT();
  const tool = mixOklch(theme.bg, theme.panel, 0.5);
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onPick}
      className={cn(
        "dm-press flex flex-col gap-1.5 rounded-lg p-1.5 pb-2 text-left text-xs text-muted-foreground ring-1 ring-border outline-none hover:text-foreground hover:ring-border-strong focus-visible:ring-2 focus-visible:ring-ring",
        selected && "text-foreground ring-2 ring-primary hover:ring-primary",
      )}
    >
      <span className="grid h-[62px] grid-cols-[26%_1fr] gap-1 rounded-md p-[5px]" style={{ background: theme.bg }}>
        <i className="rounded-sm" style={{ background: tool }} />
        <i className="flex flex-col gap-1 rounded-sm p-[5px]" style={{ background: theme.panel }}>
          <u className="block h-3 rounded-[3px]" style={{ background: theme.tile }} />
          <u className="block h-1 w-[46%] rounded-[3px]" style={{ background: theme.accent }} />
        </i>
      </span>
      <span className="px-0.5">{t(`theme:palette.${theme.id}`)}</span>
    </button>
  );
}

/** 选颜色：一个圆色块，系统的取色器盖满整个圆、看不见 */
function ColorField(props: { label: string; value: string; onChange(value: string): void }) {
  return (
    <Tip label={props.label}>
      <label
        aria-label={props.label}
        className="dm-touch-target relative size-7 shrink-0 overflow-hidden rounded-full ring-1 ring-border focus-within:ring-2 focus-within:ring-ring"
        style={{ background: props.value }}
      >
        <input
          type="color"
          className="absolute inset-0 size-full opacity-0"
          value={props.value}
          onChange={(event) => props.onChange(event.currentTarget.value)}
        />
      </label>
    </Tip>
  );
}

const isCustom = (env: SettingsEnv) => env.settings.appearance.palette === CUSTOM_ID;
const bases = (env: SettingsEnv) => env.settings.custom[env.scheme];
/** 改自定义方案的窗口底或面板底：只改当前明暗那一套 */
const setBase = (env: SettingsEnv, key: "bg" | "panel", value: string) =>
  env.patch({ custom: { [env.scheme]: { [key]: value } } });

function ModeControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  const icons = { light: <Sun />, dark: <Moon />, system: <Monitor /> };
  return (
    <Segmented<ColorMode>
      label={t("settings:mode.name")}
      value={env.settings.appearance.mode}
      options={(["light", "dark", "system"] as const).map((mode) => ({
        value: mode,
        label: t(`theme:mode.${mode}`),
        icon: icons[mode],
      }))}
      onChange={(mode) => env.patch({ appearance: { mode } })}
    />
  );
}

function LanguageControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  return (
    <Segmented<Language>
      label={t("settings:language.name")}
      value={env.settings.language}
      options={LANGUAGES.map((language) => ({
        value: language,
        label: t(`theme:language.${language}`),
      }))}
      onChange={(language) => env.patch({ language })}
    />
  );
}

function MenuControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  const icons = {
    full: <PanelLeftOpen />,
    icons: <PanelLeft />,
    hidden: <PanelLeftClose />,
  };
  return (
    <Segmented<MenuMode>
      label={t("settings:menu.name")}
      value={env.settings.menu.mode}
      options={(["full", "icons", "hidden"] as const).map((mode) => ({
        value: mode,
        label: t(`settings:menu.${mode}`),
        icon: icons[mode],
      }))}
      onChange={(mode) => env.patch({ menu: { mode } })}
    />
  );
}

function Translated({ k, children }: { k: string; children(label: string): React.ReactNode }) {
  const { t } = useT();
  return <>{children(t(k))}</>;
}

const ITEMS: SettingItem[] = [
  {
    id: "mode",
    name: "settings:mode.name",
    note: "settings:mode.note",
    control: (env) => <ModeControl env={env} />,
  },
  {
    id: "palette",
    name: "settings:palette.name",
    note: "settings:palette.note",
    block: true,
    control: (env) => (
      <div className="grid grid-cols-4 gap-2.5">
        {[...PALETTES.map((p) => p.id), CUSTOM_ID].map((id) => (
          <PaletteCard
            key={id}
            theme={resolveTheme(id, env.scheme, env.settings.custom)}
            selected={env.settings.appearance.palette === id}
            onPick={() => env.patch({ appearance: { palette: id } })}
          />
        ))}
      </div>
    ),
  },
  {
    id: "custom-accent",
    name: "settings:customAccent.name",
    note: "settings:customAccent.note",
    visible: isCustom,
    control: (env) => (
      <Translated k="settings:customAccent.name">
        {(label) => (
          <ColorField
            label={label}
            value={env.settings.custom.accent}
            onChange={(accent) => env.patch({ custom: { accent } })}
          />
        )}
      </Translated>
    ),
  },
  {
    id: "custom-bg",
    name: "settings:customBg.name",
    note: "settings:customBg.note",
    visible: isCustom,
    control: (env) => (
      <Translated k="settings:customBg.name">
        {(label) => <ColorField label={label} value={bases(env).bg} onChange={(v) => setBase(env, "bg", v)} />}
      </Translated>
    ),
  },
  {
    id: "custom-panel",
    name: "settings:customPanel.name",
    note: "settings:customPanel.note",
    visible: isCustom,
    control: (env) => (
      <Translated k="settings:customPanel.name">
        {(label) => <ColorField label={label} value={bases(env).panel} onChange={(v) => setBase(env, "panel", v)} />}
      </Translated>
    ),
  },
  {
    id: "custom-radius",
    name: "settings:customRadius.name",
    note: "settings:customRadius.note",
    visible: isCustom,
    control: (env) => (
      <Translated k="settings:customRadius.name">
        {(label) => (
          <div className="flex w-60 items-center gap-3.5">
            <Slider
              aria-label={label}
              min={RADIUS_RANGE.min}
              max={RADIUS_RANGE.max}
              step={1}
              value={[env.settings.custom.radius]}
              onValueChange={(v) => env.patch({ custom: { radius: Array.isArray(v) ? v[0] : v } })}
            />
            <output className="w-8 text-right font-mono tabular-nums">{env.settings.custom.radius}</output>
          </div>
        )}
      </Translated>
    ),
  },
  {
    id: "language",
    name: "settings:language.name",
    note: "settings:language.note",
    control: (env) => <LanguageControl env={env} />,
  },
  {
    id: "menu",
    name: "settings:menu.name",
    note: "settings:menu.note",
    noteParams: { min: MENU_WIDTH.min },
    control: (env) => <MenuControl env={env} />,
  },
  {
    id: "reset-dock",
    name: "settings:resetDock.name",
    note: "settings:resetDock.note",
    control: (env) => (
      <Translated k="settings:resetDock.name">
        {(label) => (
          <Tip label={label}>
            <Button
              variant="secondary"
              size="icon-sm"
              aria-label={label}
              onClick={() => resetWithUndo(env)}
              className="dm-touch-target rounded-md"
            >
              <RotateCcw />
            </Button>
          </Tip>
        )}
      </Translated>
    ),
  },
];

export const LOOK_SECTION: SettingsSection = {
  id: "look",
  title: "settings:section.look",
  icon: <Palette />,
  items: ITEMS,
};

/** 「恢复默认版面」一点就生效，开着的分栏会被关掉：提示条说一声，带「撤销」摆回去（找茬外壳 #5） */
function resetWithUndo(env: SettingsEnv) {
  const undo = env.resetDock();
  if (!undo) return;
  toast.success(String(i18n.t("settings:resetDock.done")), {
    action: { label: String(i18n.t("settings:resetDock.undo")), onClick: undo },
  });
}
