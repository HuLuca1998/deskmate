import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { ISLAND_GRID_LIMITS, ISLAND_SIZES, type IslandSize } from "../../../../server/src/contract/island.ts";
import { type IslandSettings, OPACITY, PET_SKINS, type PetSkinId } from "../../../../server/src/contract/settings.ts";
import { useT } from "../../i18n/use-t.ts";
import { Segmented } from "../settings/segmented.tsx";

/** 紧凑的滑杆项：供组件库弹窗里实时调灵动岛尺寸与显示参数（product.md 第 74 条） */
function CompactSlider(props: {
  label: string;
  min: number;
  max: number;
  value: number;
  format(value: number): string;
  onChange(value: number): void;
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl bg-secondary/45 px-2.5 py-2 shadow-[inset_0_0_0_1px_var(--border)]">
      <div className="flex items-center justify-between gap-2 text-caption">
        <span className="truncate font-medium text-foreground">{props.label}</span>
        <output className="shrink-0 font-mono text-caption font-medium text-muted-foreground tabular-nums">
          {props.format(props.value)}
        </output>
      </div>
      <Slider
        aria-label={props.label}
        min={props.min}
        max={props.max}
        step={1}
        value={[props.value]}
        onValueChange={(v) => props.onChange(Array.isArray(v) ? (v[0] ?? props.value) : v)}
      />
    </div>
  );
}

/**
 * 组件库弹窗内嵌的灵动岛实时参数面板（product.md 第 74 条）：
 * 边调列数、行数、常驻显示行数、大小、不透明度、背景、固定展开，边直接拖放组件到灵动岛。
 */
export function LibraryIslandSettings({
  island,
  patch,
}: {
  island: IslandSettings;
  patch(diff: { island: Partial<IslandSettings> }): void;
}) {
  const { t } = useT();
  const g = ISLAND_GRID_LIMITS;
  const set = (next: Partial<IslandSettings>) => patch({ island: next });
  return (
    <section
      aria-label={t("shell:library.islandSettings")}
      className="flex flex-col gap-2.5 border-b border-border bg-card/45 px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-caption font-semibold tracking-wide text-muted-foreground">
          {t("shell:library.islandSettings")}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-full bg-secondary/55 px-2.5 py-1 text-caption font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]">
            <span>{t("settings:island.enabled.name")}</span>
            <Switch
              aria-label={t("settings:island.enabled.name")}
              checked={island.enabled}
              onCheckedChange={(enabled) => set({ enabled })}
            />
          </div>
          <Segmented<IslandSize>
            label={t("settings:island.size.name")}
            value={island.size}
            options={ISLAND_SIZES.map((size) => ({ value: size, label: t(`settings:island.size.${size}`) }))}
            onChange={(size) => set({ size })}
          />
          <Segmented<IslandSettings["background"]>
            label={t("settings:island.background.name")}
            value={island.background}
            options={(["clear", "panel"] as const).map((value) => ({
              value,
              label: t(`settings:island.background.${value}`),
            }))}
            onChange={(background) => set({ background })}
          />
          <div className="flex items-center gap-1.5 rounded-full bg-secondary/55 px-2.5 py-1 text-caption font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]">
            <span>{t("settings:island.pet.name")}</span>
            <Switch
              aria-label={t("settings:island.pet.name")}
              checked={island.pet}
              onCheckedChange={(pet) => set({ pet })}
            />
          </div>
          {island.pet ? (
            <Segmented<PetSkinId>
              label={t("settings:island.petSkin.name")}
              value={island.petSkin}
              options={PET_SKINS.map((skin) => ({ value: skin, label: t(`settings:island.petSkin.${skin}`) }))}
              onChange={(petSkin) => set({ petSkin })}
            />
          ) : null}
          <div className="flex items-center gap-1.5 rounded-full bg-secondary/55 px-2.5 py-1 text-caption font-medium text-foreground shadow-[inset_0_0_0_1px_var(--border)]">
            <span>{t("settings:island.expanded.name")}</span>
            <Switch
              aria-label={t("settings:island.expanded.name")}
              checked={island.expanded}
              onCheckedChange={(expanded) => set({ expanded })}
            />
          </div>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <CompactSlider
          label={t("settings:island.cols.name")}
          min={g.minCols}
          max={g.maxCols}
          value={island.cols}
          format={String}
          onChange={(cols) => set({ cols })}
        />
        <CompactSlider
          label={t("settings:island.rows.name")}
          min={g.minRows}
          max={g.maxRows}
          value={island.rows}
          format={String}
          onChange={(rows) => set({ rows })}
        />
        <CompactSlider
          label={t("settings:island.pinnedRows.name")}
          min={0}
          max={island.rows}
          value={Math.min(island.pinnedRows, island.rows)}
          format={(v) => (v === 0 ? t("settings:island.pinnedRows.off") : String(v))}
          onChange={(pinnedRows) => set({ pinnedRows })}
        />
        <CompactSlider
          label={t("settings:island.opacity.name")}
          min={OPACITY.min * 100}
          max={OPACITY.max * 100}
          value={Math.round(island.opacity * 100)}
          format={(v) => `${v}%`}
          onChange={(v) => set({ opacity: v / 100 })}
        />
      </div>
    </section>
  );
}
