/**
 * agent 发来的提问表单（ACP elicitation，JSON Schema 的一个子集）→ 界面直接能画的字段表（adr-017 §5）。
 * 卡片种类由字段决定：有选项的单选是决策卡，array 是多选卡，字符串是填空，可以几样一起。
 * 「其他」的补充文字两家写法不同（adr-002 补记）：agy 是 `<题>_other`，codex 是 `<题>_note`（`_meta.codex.role: "user_note"`）；
 * 这里认出来挂到那道题上（other），界面画在题目下面，不单独成一题。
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
  /** 选了这个选项才要补充文字（codex 的最后一项「None of the above」）；没有就是补充文字一直可填 */
  otherOption?: string;
  default?: string | number | boolean | string[];
  min?: number;
  max?: number;
  /** 密码之类：输入框不回显 */
  secret?: boolean;
}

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

function codexMeta(prop: Rec): Rec | undefined {
  const meta = isRec(prop._meta) ? prop._meta : undefined;
  return meta && isRec(meta.codex) ? meta.codex : undefined;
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
  const meta = codexMeta(prop);
  if (meta?.isSecret === true || prop.format === "password")
    field.secret = true;
  const last = field.options.at(-1);
  if (meta?.isOther === true && last) field.otherOption = last.value;
  return field;
}

/** 补充文字是哪道题的：codex 明说（questionId），agy 看名字后缀 */
function noteTarget(
  name: string,
  prop: Rec,
  names: Set<string>,
): string | undefined {
  const meta = codexMeta(prop);
  if (meta?.role === "user_note" && typeof meta.questionId === "string")
    return names.has(meta.questionId) ? meta.questionId : undefined;
  for (const suffix of ["_other", "_note"]) {
    if (name.endsWith(suffix)) {
      const base = name.slice(0, -suffix.length);
      if (names.has(base)) return base;
    }
  }
  return undefined;
}

export function describeForm(schema: Record<string, unknown>): FormField[] {
  const props = isRec(schema.properties) ? schema.properties : {};
  const required = new Set(
    Array.isArray(schema.required)
      ? schema.required.filter((r): r is string => typeof r === "string")
      : [],
  );
  const names = new Set(Object.keys(props));
  const fields: FormField[] = [];
  for (const [name, prop] of Object.entries(props)) {
    if (!isRec(prop)) continue;
    fields.push(readField(name, prop, required.has(name)));
  }
  for (const f of fields) {
    const prop = props[f.name];
    if (f.type !== "text" || !isRec(prop)) continue;
    const target = noteTarget(f.name, prop, names);
    const base = fields.find((x) => x.name === target);
    if (!target || !base || base.type === "text") continue;
    f.noteFor = target;
    base.other = f.name;
  }
  return fields;
}
