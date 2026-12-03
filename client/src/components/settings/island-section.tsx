import { PanelTop } from "lucide-react";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ISLAND_GRID_LIMITS, ISLAND_SIZES, type IslandSize } from "../../../../server/src/contract/island.ts";
import { type IslandSettings, OPACITY, PET_SKINS, type PetSkinId } from "../../../../server/src/contract/settings.ts";
import { useT } from "../../i18n/use-t.ts";
import type { SettingItem, SettingsEnv, SettingsSection } from "./sections.ts";
import { Segmented } from "./segmented.tsx";

/**
 * 设置里的「灵动岛」（product.md 第 24、28、43 条）：固定展开、大小、不透明度、背景、格子。
 * 材质（原生毛玻璃，adr-003）要等原生模块搬进正式骨架，这里先不放。
 */

const patchIsland = (env: SettingsEnv, island: Partial<IslandSettings>) => env.patch({ island });

/** 滑杆加右边的读数 */
function RangeField(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format(value: number): string;
  onChange(value: number): void;
}) {
  return (
    <div className="flex w-56 items-center gap-3">
      <Slider
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={props.step}
        value={[props.value]}
        onValueChange={(v) => props.onChange(Array.isArray(v) ? (v[0] ?? props.value) : v)}
      />
      <output className="w-10 text-right font-mono tabular-nums">{props.format(props.value)}</output>
    </div>
  );
}

function EnabledControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  return (
    <Switch
      aria-label={t("settings:island.enabled.name")}
      checked={env.settings.island.enabled}
      onCheckedChange={(enabled) => patchIsland(env, { enabled })}
    />
  );
}

function ExpandedControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  return (
    <Switch
      aria-label={t("settings:island.expanded.name")}
      checked={env.settings.island.expanded}
      onCheckedChange={(expanded) => patchIsland(env, { expanded })}
    />
  );
}

function PetControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  return (
    <Switch
      aria-label={t("settings:island.pet.name")}
      checked={env.settings.island.pet}
      onCheckedChange={(pet) => patchIsland(env, { pet })}
    />
  );
}

function PetSkinControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  return (
    <Segmented<PetSkinId>
      label={t("settings:island.petSkin.name")}
      value={env.settings.island.petSkin}
      options={PET_SKINS.map((skin) => ({ value: skin, label: t(`settings:island.petSkin.${skin}`) }))}
      onChange={(petSkin) => patchIsland(env, { petSkin })}
    />
  );
}

function SizeControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  return (
    <Segmented<IslandSize>
      label={t("settings:island.size.name")}
      value={env.settings.island.size}
      options={ISLAND_SIZES.map((size) => ({ value: size, label: t(`settings:island.size.${size}`) }))}
      onChange={(size) => patchIsland(env, { size })}
    />
  );
}

function BackgroundControl({ env }: { env: SettingsEnv }) {
  const { t } = useT();
  return (
    <Segmented<IslandSettings["background"]>
      label={t("settings:island.background.name")}
      value={env.settings.island.background}
      options={(["clear", "panel"] as const).map((value) => ({
        value,
        label: t(`settings:island.background.${value}`),
      }))}
      onChange={(background) => patchIsland(env, { background })}
    />
  );
}

function Range({ env, kind }: { env: SettingsEnv; kind: "opacity" | "cols" | "rows" | "pinnedRows" }) {
  const { t } = useT();
  const g = ISLAND_GRID_LIMITS;
  const island = env.settings.island;
  const label = t(`settings:island.${kind}.name`);
  if (kind === "opacity") {
    return (
      <RangeField
        label={label}
        min={OPACITY.min * 100}
        max={OPACITY.max * 100}
        step={1}
        value={Math.round(island.opacity * 100)}
        format={(v) => `${v}%`}
        onChange={(v) => patchIsland(env, { opacity: v / 100 })}
      />
    );
  }
  if (kind === "pinnedRows") {
    return (
      <RangeField
        label={label}
        min={0}
        max={island.rows}
        step={1}
        value={Math.min(island.pinnedRows, island.rows)}
        format={(v) => (v === 0 ? t("settings:island.pinnedRows.off") : String(v))}
        onChange={(v) => patchIsland(env, { pinnedRows: v })}
      />
    );
  }
  const [min, max] = kind === "cols" ? [g.minCols, g.maxCols] : [g.minRows, g.maxRows];
  return (
    <RangeField
      label={label}
      min={min}
      max={max}
      step={1}
      value={island[kind]}
      format={String}
      onChange={(v) => patchIsland(env, { [kind]: v })}
    />
  );
}

const ITEMS: SettingItem[] = [
  {
    id: "island-enabled",
    name: "settings:island.enabled.name",
    note: "settings:island.enabled.note",
    control: (env) => <EnabledControl env={env} />,
  },
  {
    id: "island-pet",
    name: "settings:island.pet.name",
    note: "settings:island.pet.note",
    control: (env) => <PetControl env={env} />,
  },
  {
    id: "island-pet-skin",
    name: "settings:island.petSkin.name",
    note: "settings:island.petSkin.note",
    control: (env) => <PetSkinControl env={env} />,
  },
  {
    id: "island-expanded",
    name: "settings:island.expanded.name",
    note: "settings:island.expanded.note",
    control: (env) => <ExpandedControl env={env} />,
  },
  {
    id: "island-pinned-rows",
    name: "settings:island.pinnedRows.name",
    note: "settings:island.pinnedRows.note",
    control: (env) => <Range env={env} kind="pinnedRows" />,
  },
  {
    id: "island-size",
    name: "settings:island.size.name",
    note: "settings:island.size.note",
    control: (env) => <SizeControl env={env} />,
  },
  {
    id: "island-opacity",
    name: "settings:island.opacity.name",
    note: "settings:island.opacity.note",
    control: (env) => <Range env={env} kind="opacity" />,
  },
  {
    id: "island-background",
    name: "settings:island.background.name",
    note: "settings:island.background.note",
    control: (env) => <BackgroundControl env={env} />,
  },
  {
    id: "island-cols",
    name: "settings:island.cols.name",
    note: "settings:island.cols.note",
    noteParams: { min: ISLAND_GRID_LIMITS.minCols, max: ISLAND_GRID_LIMITS.maxCols },
    control: (env) => <Range env={env} kind="cols" />,
  },
  {
    id: "island-rows",
    name: "settings:island.rows.name",
    note: "settings:island.rows.note",
    noteParams: { min: ISLAND_GRID_LIMITS.minRows, max: ISLAND_GRID_LIMITS.maxRows },
    control: (env) => <Range env={env} kind="rows" />,
  },
];

export const ISLAND_SECTION: SettingsSection = {
  id: "island",
  title: "settings:section.island",
  icon: <PanelTop />,
  items: ITEMS,
};
