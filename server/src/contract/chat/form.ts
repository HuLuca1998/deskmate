/**
 * agent 发来的提问表单（ACP elicitation，JSON Schema 的一个子集）→ 界面直接能画的字段表（adr-017 §5）。
 * 卡片种类由字段决定：有选项的单选是决策卡，array 是多选卡，字符串是填空，可以几样一起。
 * 各家 agent 在标准之外的提示（密码、「其他」、补充文字是哪道题的）由服务端的适配文件（server/src/chat/agents/）
 * 认出来，写进每道题的 `_meta.deskmate`（FormHint）；这里只读它，不认识哪一家。
 * 补充文字挂到那道题上（other），界面画在题目下面，不单独成一题。
 */

export type FieldType = "single" | "multi" | "text" | "number" | "boolean";

export interface FormOption {
  value: string;
  label: string;
  description?: string;
}

export interface FormField {
  name: string;
  title: string;
  description?: string;
  type: FieldType;
  required: boolean;
  options: FormOption[];
  /** 补充文字挂在哪个字段名上（这道题的「其他」） */
  other?: string;
  /** 这一项本身是别的题的补充文字，不单独画 */
  noteFor?: string;
  /** 选了这个选项才要补充文字（比如最后一项「None of the above」）；没有就是补充文字一直可填 */
  otherOption?: string;
  default?: string | number | boolean | string[];
  min?: number;
  max?: number;
  /** 密码之类：输入框不回显 */
  secret?: boolean;
}

/** 服务端写进每道题 `_meta.deskmate` 的提示 */
export interface FormHint {
  /** 密码之类，不回显 */
  secret?: true;
  /** 最后一个选项是「其他」：选了它才要补充文字 */
  otherIsLast?: true;
  /** 这一项是这道题的补充文字 */
  noteFor?: string;
}

export const HINT_KEY = "deskmate";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 2000): string | undefined =>
  typeof v === "string" ? v.slice(0, max) : undefined;

function readOptions(prop: Rec): FormOption[] {
  const out: FormOption[] = [];
  const list = Array.isArray(prop.oneOf)
    ? prop.oneOf
    : Array.isArray(prop.anyOf)
      ? prop.anyOf
      : undefined;
  if (list) {
    for (const o of list) {
      if (
        !isRec(o) ||
        (typeof o.const !== "string" && typeof o.const !== "number")
      )
        continue;
      const value = String(o.const);
      const opt: FormOption = { value, label: text(o.title, 500) ?? value };
      const d = text(o.description);
      if (d) opt.description = d;
      out.push(opt);
    }
    return out;
  }
  if (Array.isArray(prop.enum)) {
    const names = Array.isArray(prop.enumNames) ? prop.enumNames : [];
    prop.enum.forEach((v, i) => {
      if (typeof v !== "string" && typeof v !== "number") return;
      out.push({ value: String(v), label: text(names[i], 500) ?? String(v) });
    });
  }
  return out;
}

/** 读服务端写的提示，逐项检查（存盘读回来的旧记录也走这里） */
export function hintOf(prop: Rec): FormHint {
  const meta = isRec(prop._meta) ? prop._meta[HINT_KEY] : undefined;
  if (!isRec(meta)) return {};
  const hint: FormHint = {};
  if (meta.secret === true) hint.secret = true;
  if (meta.otherIsLast === true) hint.otherIsLast = true;
  if (typeof meta.noteFor === "string") hint.noteFor = meta.noteFor;
  return hint;
}

function readField(name: string, prop: Rec, required: boolean): FormField {
  const title = text(prop.title, 500) ?? name;
  const field: FormField = { name, title, type: "text", required, options: [] };
  const description = text(prop.description);
  if (description) field.description = description;
  if (prop.type === "array") {
    field.type = "multi";
    field.options = isRec(prop.items) ? readOptions(prop.items) : [];
    if (typeof prop.minItems === "number") field.min = prop.minItems;
    if (typeof prop.maxItems === "number") field.max = prop.maxItems;
    if (Array.isArray(prop.default))
      field.default = prop.default.filter(
        (v): v is string => typeof v === "string",
      );
  } else if (prop.type === "boolean") {
    field.type = "boolean";
    if (typeof prop.default === "boolean") field.default = prop.default;
  } else if (prop.type === "number" || prop.type === "integer") {
    field.type = "number";
    if (typeof prop.minimum === "number") field.min = prop.minimum;
    if (typeof prop.maximum === "number") field.max = prop.maximum;
    if (typeof prop.default === "number") field.default = prop.default;
  } else {
    const options = readOptions(prop);
    if (options.length > 0) {
      field.type = "single";
      field.options = options;
    } else {
      if (typeof prop.minLength === "number") field.min = prop.minLength;
      if (typeof prop.maxLength === "number") field.max = prop.maxLength;
    }
    if (typeof prop.default === "string") field.default = prop.default;
  }
  const hint = hintOf(prop);
  if (hint.secret || prop.format === "password") field.secret = true;
  const last = field.options.at(-1);
  if (hint.otherIsLast && last) field.otherOption = last.value;
  return field;
}

export function describeForm(schema: Record<string, unknown>): FormField[] {
  const props = isRec(schema.properties) ? schema.properties : {};
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((r): r is string => typeof r === "string")
      : [],
  );
  const fields: FormField[] = [];
  for (const [name, prop] of Object.entries(props)) {
    if (!isRec(prop)) continue;
    fields.push(readField(name, prop, required.has(name)));
  }
  for (const f of fields) {
    const prop = props[f.name];
    if (f.type !== "text" || !isRec(prop)) continue;
    const target = hintOf(prop).noteFor;
    const base = fields.find((x) => x.name === target);
    if (!target || !base || base.type === "text") continue;
    f.noteFor = target;
    base.other = f.name;
  }
  return fields;
}
