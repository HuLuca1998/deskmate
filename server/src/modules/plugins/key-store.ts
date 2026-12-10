import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { JsonFile } from "../../store/json-file.ts";

/**
 * 一个插件一份「键 → 值」的 JSON 存盘，按字节封顶。ctx.data 和 ctx.cache 是同一种东西、只差目录、文件名、
 * 键的写法和上限（adr-014）：各开一个实例。
 * 每个键多大记着（sizes），改一个键只序列化那一个值，不把整份重新量一遍。
 */
export interface KeyStoreOptions {
  /** 这个插件的那份文件放哪个目录；没有目录（测试）就只在内存里 */
  dirOf(id: string): string | undefined;
  file: string;
  /** 键的写法 */
  key: RegExp;
  maxBytes: number;
  /** 整份存时值不是对象，报哪个字段 */
  field: string;
}

interface Entry {
  file: JsonFile;
  values: Record<string, unknown>;
  sizes: Map<string, number>;
  total: number;
}

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
/** 一个键在整份 JSON 里占多少：键、值、冒号和逗号 */
const cost = (key: string, bytes: number) => bytesOf(key) + bytes + 2;

export class KeyStore {
  private readonly o: KeyStoreOptions;
  private readonly entries = new Map<string, Entry>();

  constructor(options: KeyStoreOptions) {
    this.o = options;
  }

  private index(
    values: Record<string, unknown>,
  ): Pick<Entry, "sizes" | "total"> {
    const sizes = new Map<string, number>();
    let total = 0;
    for (const [key, value] of Object.entries(values)) {
      const bytes = bytesOf(value);
      sizes.set(key, bytes);
      total += cost(key, bytes);
    }
    return { sizes, total };
  }

  private entry(id: string): Entry {
    let e = this.entries.get(id);
    if (!e) {
      const file = new JsonFile(this.o.dirOf(id), this.o.file, {
        compact: true,
      });
      const raw = file.read();
      const values =
        typeof raw === "object" && raw !== null && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : {};
      e = { file, values, ...this.index(values) };
      this.entries.set(id, e);
    }
    return e;
  }

  /** 整份取（就是内存里那一份，别改它） */
  get(id: string): Record<string, unknown> {
    return this.entry(id).values;
  }

  /** 只改一个键；value 为 null 是删掉这个键；maxBytes 是这个插件按清单申请到的上限 */
  patch(id: string, key: string, value: unknown, maxBytes?: number): void {
    if (!this.o.key.test(key))
      throw new ApiError(ERRORS.invalid, { field: "key" });
    const e = this.entry(id);
    const old = e.sizes.get(key);
    const bytes = value === null ? undefined : bytesOf(value);
    const total =
      e.total -
      (old === undefined ? 0 : cost(key, old)) +
      (bytes === undefined ? 0 : cost(key, bytes));
    const count =
      e.sizes.size -
      (old === undefined ? 0 : 1) +
      (bytes === undefined ? 0 : 1);
    if (total + (count ? 1 : 2) > (maxBytes ?? this.o.maxBytes))
      throw new ApiError(ERRORS.tooLarge);
    if (bytes === undefined) {
      delete e.values[key];
      e.sizes.delete(key);
    } else {
      // 不用赋值：键叫 __proto__ 时赋值会改原型
      Object.defineProperty(e.values, key, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      });
      e.sizes.set(key, bytes);
    }
    e.total = total;
    e.file.write(e.values);
  }

  /** 整份换掉 */
  save(id: string, value: unknown, maxBytes?: number): void {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      throw new ApiError(ERRORS.invalid, { field: this.o.field });
    const values = value as Record<string, unknown>;
    const next = this.index(values);
    if (next.total + (next.sizes.size ? 1 : 2) > (maxBytes ?? this.o.maxBytes))
      throw new ApiError(ERRORS.tooLarge);
    const e = this.entry(id);
    Object.assign(e, { values, ...next });
    e.file.write(values);
  }

  /** 丢掉这个插件的这一份：还没落盘的不写了，内存里的忘掉（盘上的文件由调用方删目录） */
  drop(id: string): void {
    this.entries.get(id)?.file.discard();
    this.entries.delete(id);
  }

  ids(): string[] {
    return [...this.entries.keys()];
  }

  flush(): void {
    for (const e of this.entries.values()) e.file.flush();
  }
}
