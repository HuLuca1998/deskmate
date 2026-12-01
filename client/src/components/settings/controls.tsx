import type { ReactNode } from "react";
import { Icon, type IconName } from "../icons/icons.tsx";

/**
 * 设置里的几种控件。一行一项：左边名字和一句说明，右边控件靠右（product.md 第 43 条）。
 * 控件比较大的（主题小样）另起一行占满。
 */

export function SettingRow(props: {
  name: string;
  note: string;
  block?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={props.block ? "set-row set-block" : "set-row"}>
      <div className="set-text">
        <b>{props.name}</b>
        <small>{props.note}</small>
      </div>
      {props.children}
    </div>
  );
}

export interface SegOption<T extends string> {
  value: T;
  icon: IconName;
  label: string;
}

/** 几选一：一排图标，选中的那个亮着 */
export function Segmented<T extends string>(props: {
  label: string;
  value: T;
  options: readonly SegOption<T>[];
  onChange(value: T): void;
}) {
  return (
    <fieldset
      className={props.options.length > 2 ? "seg wide" : "seg"}
      aria-label={props.label}
    >
      {props.options.map((option) => {
        const selected = option.value === props.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={selected}
            className={selected ? "selected" : undefined}
            title={option.label}
            aria-label={option.label}
            onClick={() => props.onChange(option.value)}
          >
            <Icon name={option.icon} />
          </button>
        );
      })}
    </fieldset>
  );
}

/** 选颜色：一个色块，点开是系统的取色器 */
export function ColorField(props: {
  label: string;
  value: string;
  onChange(value: string): void;
}) {
  return (
    <label
      className="swatch"
      title={props.label}
      aria-label={props.label}
      style={{ background: props.value }}
    >
      <input
        type="color"
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
      />
    </label>
  );
}

/** 拖着调一个数 */
export function RangeField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange(value: number): void;
}) {
  return (
    <div className="range">
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={1}
        value={props.value}
        aria-label={props.label}
        onChange={(event) => props.onChange(Number(event.currentTarget.value))}
      />
      <output>{props.value}</output>
    </div>
  );
}
