/**
 * 收的一端逐项检查（硬规矩 4）的积木：每个 Shape 收 unknown，对就回值、不对回 undefined。
 * 对话的事件、接口回答、存盘读回都用它声明形状，类型也从这里推出来（Out<typeof X>），同一件事只写一遍。
 */

export type Shape<T> = (v: unknown) => T | undefined;
export type Out<S> = S extends Shape<infer T> ? T : never;

/** 可选字段：缺了不算错，坏了也只丢这一项 */
export interface Opt<T> {
  opt: Shape<T>;
}

export const isRec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
/** 是普通对象就原样回（不含数组），不是回 undefined：手写逐项检查的第一步 */
export const record = (v: unknown): Record<string, unknown> | undefined =>
  isRec(v) ? v : undefined;

export const str =
  (max = 4096): Shape<string> =>
  (v) =>
    typeof v === "string" && v.length <= max ? v : undefined;
export const num: Shape<number> = (v) =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
export const int: Shape<number> = (v) =>
  Number.isInteger(v) ? (v as number) : undefined;
export const bool: Shape<boolean> = (v) =>
  typeof v === "boolean" ? v : undefined;
export const lit =
  <T extends string>(list: readonly T[]): Shape<T> =>
  (v) =>
    list.find((x) => x === v);
export const opt = <T>(s: Shape<T>): Opt<T> => ({ opt: s });
export const nullable =
  <T>(s: Shape<T>): Shape<T | null> =>
  (v) =>
    v === null ? null : s(v);

/** 列表：坏的一项丢掉（strict 时整张不认）；超过 max 项整张不认 */
export const arr =
  <T>(s: Shape<T>, max = 10_000, strict = false): Shape<T[]> =>
  (v) => {
    if (!Array.isArray(v) || v.length > max) return undefined;
    const out: T[] = [];
    for (const x of v) {
      const got = s(x);
      if (got !== undefined) out.push(got);
      else if (strict) return undefined;
    }
    return out;
  };

/** 键值表：值坏了整张不认 */
export const dict =
  <T>(s: Shape<T>, max = 200): Shape<Record<string, T>> =>
  (v) => {
    if (!isRec(v)) return undefined;
    const entries = Object.entries(v);
    if (entries.length > max) return undefined;
    const out: Record<string, T> = {};
    for (const [k, x] of entries) {
      const got = s(x);
      if (got === undefined || k.length > 200) return undefined;
      out[k] = got;
    }
    return out;
  };

type Spec = Record<string, Shape<unknown> | Opt<unknown>>;
type ReqKeys<S> = {
  [K in keyof S]: S[K] extends Opt<unknown> ? never : K;
}[keyof S];
type OptKeys<S> = Exclude<keyof S, ReqKeys<S>>;
export type ObjOut<S extends Spec> = {
  [K in ReqKeys<S>]: Out<S[K]>;
} & {
  [K in OptKeys<S>]?: S[K] extends Opt<infer T> ? T : never;
};

/** 对象：必填的缺一项整个不认；只留声明过的键 */
export const obj = <S extends Spec>(spec: S): Shape<ObjOut<S>> => {
  // 拆一次就够：每读一条都重新 Object.entries 是读整份记录时最大的开销
  const fields = Object.entries(spec).map(([k, s]) =>
    typeof s === "function"
      ? ([k, s, false] as const)
      : ([k, s.opt, true] as const),
  );
  return (v) => {
    if (!isRec(v)) return undefined;
    const out: Record<string, unknown> = {};
    for (const [k, s, isOpt] of fields) {
      const raw = v[k];
      if (isOpt && raw === undefined) continue;
      const got = s(raw);
      if (got !== undefined) out[k] = got;
      else if (!isOpt) return undefined;
    }
    return out as ObjOut<S>;
  };
};

/** 按某个键分几种：{ type: "user", … } | { type: "text", … } */
export const tagged =
  <K extends string, M extends Record<string, Shape<object>>>(
    key: K,
    map: M,
  ): Shape<{ [T in keyof M]: { [P in K]: T } & Out<M[T]> }[keyof M]> =>
  (v) => {
    if (!isRec(v)) return undefined;
    const tag = v[key];
    const s =
      typeof tag === "string" && Object.hasOwn(map, tag) ? map[tag] : undefined;
    // map 里都是 obj() 拼出来的新对象，直接把标签写上去，不再复制一份
    const got = s?.(v) as Record<string, unknown> | undefined;
    if (got) got[key] = tag;
    return got as never;
  };
