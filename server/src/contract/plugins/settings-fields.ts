/**
 * 插件设置项（docs/adr-009-外来插件与热安装.md §5）：插件在清单里列出设置项，
 * 界面层照着画进设置对话框里这个插件的分类，值由宿主存。表达不了的才用插件自带的设置页。
 * 不用完整的 JSON Schema：只认下面几种，界面层每种都有现成的控件。
 */

export type SettingsField =
  | { key: string; type: "toggle"; label: string; default: boolean }
  | {
      key: string;
      type: "number";
      label: string;
      default: number;
      min: number;
      max: number;
      step: number;
      unit?: string;
    }
  | {
      key: string;
      type: "choice";
      label: string;
      default: string;
      options: { value: string; label: string }[];
    }
  | {
      key: string;
      type: "text";
      label: string;
      default: string;
      maxLength: number;
    }
  | { key: string; type: "color"; label: string; default: string };

export type SettingsValue = boolean | number | string;

const KEY = /^[a-z][a-zA-Z0-9]{0,31}$/;
const COLOR = /^#[0-9a-f]{6}$/;
/** 一个插件最多几项设置；再多就该用自带的设置页 */
export const MAX_FIELDS = 32;
const MAX_OPTIONS = 32;
const MAX_TEXT = 2000;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 给人看的短文字：非空、不太长 */
export function readLabel(raw: unknown, max = 60): string | undefined {
  if (typeof raw !== "string") return undefined;
  const text = raw.trim();
  return text.length > 0 && text.length <= max ? text : undefined;
}

const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

/** 一项设置；坏的回 undefined，由调用方记下是第几项坏了 */
export function readField(raw: unknown): SettingsField | undefined {
  const r = record(raw);
  if (!r || typeof r.key !== "string" || !KEY.test(r.key)) return undefined;
  const label = readLabel(r.label);
  if (!label) return undefined;
  const key = r.key;
  switch (r.type) {
    case "toggle":
      return typeof r.default === "boolean"
        ? { key, type: "toggle", label, default: r.default }
        : undefined;
    case "number": {
      const min = num(r.min);
      const max = num(r.max);
      const step = num(r.step) ?? 1;
      const def = num(r.default);
      if (min === undefined || max === undefined || def === undefined)
        return undefined;
      if (min >= max || step <= 0 || def < min || def > max) return undefined;
      const unit = readLabel(r.unit, 8);
      return {
        key,
        type: "number",
        label,
        default: def,
        min,
        max,
        step,
        ...(unit ? { unit } : {}),
      };
    }
    case "choice": {
      if (
        !Array.isArray(r.options) ||
        r.options.length === 0 ||
        r.options.length > MAX_OPTIONS
      ) {
        return undefined;
      }
      const options: { value: string; label: string }[] = [];
      for (const o of r.options) {
        const or = record(o);
        const value =
          or && typeof or.value === "string" && KEY.test(or.value)
            ? or.value
            : undefined;
        const optLabel = or ? readLabel(or.label) : undefined;
        if (!value || !optLabel || options.some((x) => x.value === value))
          return undefined;
        options.push({ value, label: optLabel });
      }
      if (
        typeof r.default !== "string" ||
        !options.some((o) => o.value === r.default)
      ) {
        return undefined;
      }
      return { key, type: "choice", label, default: r.default, options };
    }
    case "text": {
      const maxLength = num(r.maxLength) ?? 200;
      if (!Number.isInteger(maxLength) || maxLength < 1 || maxLength > MAX_TEXT)
        return undefined;
      if (typeof r.default !== "string" || r.default.length > maxLength)
        return undefined;
      return { key, type: "text", label, default: r.default, maxLength };
    }
    case "color":
      return typeof r.default === "string" && COLOR.test(r.default)
        ? { key, type: "color", label, default: r.default }
        : undefined;
    default:
      return undefined;
  }
}

/** 一个值对这项设置合不合法 */
export function fieldAccepts(
  field: SettingsField,
  value: unknown,
): value is SettingsValue {
  switch (field.type) {
    case "toggle":
      return typeof value === "boolean";
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return false;
      if (value < field.min || value > field.max) return false;
      // 按步长对齐；浮点误差留一点余量
      const steps = (value - field.min) / field.step;
      return Math.abs(steps - Math.round(steps)) < 1e-6;
    }
    case "choice":
      return (
        typeof value === "string" &&
        field.options.some((o) => o.value === value)
      );
    case "text":
      return typeof value === "string" && value.length <= field.maxLength;
    case "color":
      return typeof value === "string" && COLOR.test(value);
  }
}

/** 存下来的值：每项照设置项检查，不合法或缺的用默认值，不认识的键丢掉 */
export function readSettingsValues(
  fields: readonly SettingsField[],
  raw: unknown,
): Record<string, SettingsValue> {
  const r = record(raw) ?? {};
  const out: Record<string, SettingsValue> = {};
  for (const f of fields) {
    const v = r[f.key];
    out[f.key] = fieldAccepts(f, v) ? v : f.default;
  }
  return out;
}

/**
 * 主人改了几项：只收认识的键和合法的值；有一项不合法就整批不收，回不合法的那个键，
 * 免得改了一半。
 */
export function patchSettingsValues(
  fields: readonly SettingsField[],
  current: Record<string, SettingsValue>,
  raw: unknown,
): { values: Record<string, SettingsValue> } | { badKey: string } {
  const r = record(raw);
  if (!r) return { badKey: "" };
  const next = { ...current };
  for (const [key, value] of Object.entries(r)) {
    const f = fields.find((x) => x.key === key);
    if (!f || !fieldAccepts(f, value)) return { badKey: key };
    next[key] = value;
  }
  return { values: next };
}
