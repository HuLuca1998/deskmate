import { ChevronsUpDown } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import type { SettingsField, SettingsValue } from "../../../../server/src/contract/plugins/settings-fields.ts";
import { usePluginSettings } from "../../hooks/use-plugins.ts";
import { useT } from "../../i18n/use-t.ts";
import { pluginTextKey } from "../../plugins/plugin-text.ts";
import { Tip } from "../tooltip.tsx";
import { Segmented } from "./segmented.tsx";

/**
 * 插件设置项的控件：清单里的五种（contract/plugins/settings-fields.ts）各对一种现成的控件。
 * 值先按本地画（乐观更新），server 查过存好的为准（usePluginSettings）。
 */

/** 打字、拖颜色这类一秒改很多次的：停手一会儿再交，别每个字都写一次盘 */
const SETTLE_MS = 400;

/** 选项不多时平铺成一排，多了收进下拉 */
const MAX_SEGMENTS = 4;

function TextField(props: { label: string; value: string; maxLength: number; onCommit(value: string): void }) {
  const [draft, setDraft] = useState(props.value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const commit = useRef(props.onCommit);
  commit.current = props.onCommit;
  // 别处改了（插件自己的设置页、别的窗口）：跟着换
  useEffect(() => setDraft(props.value), [props.value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <Input
      aria-label={props.label}
      value={draft}
      maxLength={props.maxLength}
      className="h-8 w-56 select-text"
      onChange={(event) => {
        const next = event.currentTarget.value;
        setDraft(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => commit.current(next), SETTLE_MS);
      }}
      onBlur={() => {
        clearTimeout(timer.current);
        if (draft !== props.value) commit.current(draft);
      }}
    />
  );
}

function ChoiceField(props: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange(value: string): void;
}) {
  if (props.options.length <= MAX_SEGMENTS) {
    return <Segmented label={props.label} value={props.value} options={props.options} onChange={props.onChange} />;
  }
  const current = props.options.find((o) => o.value === props.value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={props.label}
        className="dm-press dm-touch-target flex h-7 w-56 items-center justify-between gap-2 rounded-md border border-input px-2.5 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/30"
      >
        <span className="truncate">{current?.label}</span>
        <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuRadioGroup value={props.value} onValueChange={(value) => props.onChange(String(value))}>
          {props.options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 一项插件设置的控件。设置还没取到时先空着 */
export function PluginFieldControl({ plugin, field }: { plugin: string; field: SettingsField }) {
  const { t } = useT();
  const { settings, set } = usePluginSettings(plugin);
  const value: SettingsValue | undefined = settings?.values[field.key];
  if (value === undefined) return <span className="h-8 w-56" />;
  const label = t(pluginTextKey.field(plugin, field.key));
  const change = (next: SettingsValue) => set(field.key, next);
  switch (field.type) {
    case "toggle":
      return <Switch aria-label={label} checked={value === true} onCheckedChange={(on) => change(on)} />;
    case "number": {
      const n = typeof value === "number" ? value : field.default;
      const unit = field.unit ? t(pluginTextKey.unit(plugin, field.key)) : "";
      return (
        <div className="flex w-56 items-center gap-3">
          <Slider
            aria-label={label}
            min={field.min}
            max={field.max}
            step={field.step}
            value={[n]}
            onValueChange={(v) => change(Array.isArray(v) ? (v[0] ?? n) : v)}
          />
          <output className="min-w-10 text-right font-mono text-xs tabular-nums">
            {n}
            {unit}
          </output>
        </div>
      );
    }
    case "choice":
      return (
        <ChoiceField
          label={label}
          value={String(value)}
          options={field.options.map((o) => ({
            value: o.value,
            label: t(pluginTextKey.option(plugin, field.key, o.value)),
          }))}
          onChange={change}
        />
      );
    case "text":
      return <TextField label={label} value={String(value)} maxLength={field.maxLength} onCommit={change} />;
    case "color":
      return (
        <Tip label={String(value)}>
          <input
            type="color"
            aria-label={label}
            value={String(value)}
            className="dm-touch-target h-7 w-12 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
            onChange={(event) => change(event.currentTarget.value)}
          />
        </Tip>
      );
  }
}
