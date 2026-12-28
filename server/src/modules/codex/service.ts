import fs from "node:fs";
import path from "node:path";
import {
  COMPLEX,
  ComplexValueError,
  childTables,
  getValue,
  hasTable,
  parseDoc,
  removeTables,
  renderDoc,
  type Scalar,
  setValue,
  type TomlDoc,
} from "../../codex/toml-lines.ts";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type {
  CodexModel,
  CodexPatch,
  CodexProvider,
  CodexView,
} from "../../contract/codex.ts";

/**
 * Codex 设置页（product.md 第 92 条）：改的是主人电脑上 codex 自己的文件，终端里的 codex 也跟着变。
 * config.toml 只动那几项（toml-lines 按行改），auth.json 只动 OPENAI_API_KEY；写之前留一份 .bak，
 * 写的时候先写临时文件再改名，文件是软链（dotfiles）就写到它指着的那份。不认识 HTTP。
 */

interface Publisher {
  publish(type: "codex.changed", payload: unknown): unknown;
}

export interface CodexDeps {
  home: string;
  /** 主人 shell 的环境（CODEX_HOME、OPENAI_API_KEY 看这里；app 从 Dock 打开时自己的环境里没有） */
  env(): Promise<Record<string, string>>;
  events: Publisher;
}

/** config.toml 顶层的几项：界面的名字 → 文件里的键 */
const TOP = {
  model: "model",
  modelProvider: "model_provider",
  reasoningEffort: "model_reasoning_effort",
  modelCatalogJson: "model_catalog_json",
} as const;
const PROVIDER = {
  name: "name",
  baseUrl: "base_url",
  wireApi: "wire_api",
  supportsWebsockets: "supports_websockets",
} as const;
const PROVIDERS = "model_providers";
/** 密钥够长才露末尾 4 位：短的露 4 位等于露了大半 */
const TAIL_MIN = 16;
const CATALOG_MAX = 8 * 1024 * 1024;

type Read<T> = { state: "ok"; value: T } | { state: "missing" | "unreadable" };

function readText(file: string): Read<string> {
  try {
    return { state: "ok", value: fs.readFileSync(file, "utf8") };
  } catch (e) {
    return {
      state:
        (e as NodeJS.ErrnoException).code === "ENOENT"
          ? "missing"
          : "unreadable",
    };
  }
}

function readJsonObject(file: string): Read<Record<string, unknown>> {
  const got = readText(file);
  if (got.state !== "ok") return got;
  try {
    const raw: unknown = JSON.parse(got.value);
    return typeof raw === "object" && raw !== null && !Array.isArray(raw)
      ? { state: "ok", value: raw as Record<string, unknown> }
      : { state: "unreadable" };
  } catch {
    return { state: "unreadable" };
  }
}

/** 先留 .bak，再写临时文件改名；软链写到真身，权限照旧 */
export function writeKeepingBackup(
  file: string,
  text: string,
  mode?: number,
): void {
  let target = file;
  let oldMode: number | undefined;
  try {
    target = fs.realpathSync(file);
    oldMode = fs.statSync(target).mode & 0o777;
    fs.copyFileSync(target, `${file}.bak`);
  } catch {
    // 原来没有这个文件：不用留底
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.deskmate-tmp`;
  fs.writeFileSync(temp, text, { mode: oldMode ?? mode ?? 0o644 });
  fs.chmodSync(temp, oldMode ?? mode ?? 0o644);
  fs.renameSync(temp, target);
}

const asString = (v: unknown): string | undefined =>
  typeof v === "string" ? v : undefined;
const scalarString = (
  v: Scalar | typeof COMPLEX | undefined,
): string | undefined => (typeof v === "string" ? v : undefined);

/** 模型表：{ models: [...] } 或直接一个数组；坏的项丢掉 */
export function readModels(raw: unknown): CodexModel[] {
  const list = Array.isArray(raw)
    ? raw
    : (raw as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return [];
  const out: CodexModel[] = [];
  for (const m of list.slice(0, 500)) {
    if (typeof m !== "object" || m === null) continue;
    const r = m as Record<string, unknown>;
    const slug = asString(r.slug);
    if (!slug) continue;
    const levels = Array.isArray(r.supported_reasoning_levels)
      ? r.supported_reasoning_levels
      : [];
    const efforts = levels
      .map((l) => asString((l as { effort?: unknown } | null)?.effort))
      .filter((x): x is string => x !== undefined);
    out.push({
      slug,
      name: asString(r.display_name),
      efforts,
      defaultEffort: asString(r.default_reasoning_level),
      hidden: r.visibility === "hide",
    });
  }
  return out;
}

export class CodexService {
  private readonly d: CodexDeps;
  /** 写排队：两次请求叠在一起时后一次读到前一次写完的文件 */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(deps: CodexDeps) {
    this.d = deps;
  }

  private async dir(): Promise<string> {
    const set = (await this.d.env()).CODEX_HOME;
    if (!set) return path.join(this.d.home, ".codex");
    return set.startsWith("~/") ? path.join(this.d.home, set.slice(2)) : set;
  }

  /** model_catalog_json 的路径：~ 开头按家目录，相对的按 codex 目录 */
  private catalogPath(dir: string, raw: string): string {
    if (raw.startsWith("~/")) return path.join(this.d.home, raw.slice(2));
    return path.resolve(dir, raw);
  }

  async view(): Promise<CodexView> {
    const env = await this.d.env();
    const dir = await this.dir();
    const conf = readText(path.join(dir, "config.toml"));
    const doc = parseDoc(conf.state === "ok" ? conf.value : "");
    const top = (key: string) => getValue(doc, [], key);
    const locked = Object.entries(TOP)
      .filter(([, key]) => top(key) === COMPLEX)
      .map(([name]) => name);
    const providers: CodexProvider[] = childTables(doc, [PROVIDERS]).map(
      (id) => {
        const get = (key: string) => getValue(doc, [PROVIDERS, id], key);
        const ws = get(PROVIDER.supportsWebsockets);
        return {
          id,
          name: scalarString(get(PROVIDER.name)),
          baseUrl: scalarString(get(PROVIDER.baseUrl)),
          wireApi: scalarString(get(PROVIDER.wireApi)),
          supportsWebsockets: typeof ws === "boolean" ? ws : undefined,
          authCommand: hasTable(doc, [PROVIDERS, id, "auth"]),
        };
      },
    );
    const catalogRaw = scalarString(top(TOP.modelCatalogJson));
    const catalog = this.readCatalog(dir, catalogRaw);
    const auth = readJsonObject(path.join(dir, "auth.json"));
    const key =
      auth.state === "ok" ? asString(auth.value.OPENAI_API_KEY) : undefined;
    return {
      dir,
      config: conf.state,
      auth: auth.state,
      model: scalarString(top(TOP.model)),
      modelProvider: scalarString(top(TOP.modelProvider)),
      reasoningEffort: scalarString(top(TOP.reasoningEffort)),
      modelCatalogJson: catalogRaw,
      locked,
      providers,
      catalog: { source: catalog.source, state: catalog.state },
      models: catalog.models,
      apiKey: {
        set: Boolean(key),
        tail: key && key.length >= TAIL_MIN ? key.slice(-4) : undefined,
      },
      chatgpt: auth.state === "ok" && Boolean(auth.value.tokens),
      envApiKey: Boolean(env.OPENAI_API_KEY),
    };
  }

  /** 设了 model_catalog_json 就读它；没设读 codex 自己缓存的模型表 */
  private readCatalog(
    dir: string,
    raw: string | undefined,
  ): {
    source: CodexView["catalog"]["source"];
    state: CodexView["catalog"]["state"];
    models: CodexModel[];
  } {
    const source = raw ? "catalog" : "cache";
    const file = raw
      ? this.catalogPath(dir, raw)
      : path.join(dir, "models_cache.json");
    try {
      if (fs.statSync(file).size > CATALOG_MAX)
        return { source, state: "unreadable", models: [] };
    } catch {
      return raw
        ? { source, state: "missing", models: [] }
        : { source: "none", state: "missing", models: [] };
    }
    const got = readJsonObject(file);
    if (got.state !== "ok") return { source, state: got.state, models: [] };
    return { source, state: "ok", models: readModels(got.value) };
  }

  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  updateConfig(patch: CodexPatch): Promise<CodexView> {
    return this.serial(async () => {
      const file = path.join(await this.dir(), "config.toml");
      const conf = readText(file);
      // 读不了（没权限、原处是个文件夹）：不去覆盖，直说是哪个文件。以前抛普通 Error，界面只有「内部出错了」
      if (conf.state === "unreadable")
        throw new ApiError(ERRORS.codexConfigUnreadable, { path: file });
      const doc = parseDoc(conf.state === "ok" ? conf.value : "");
      const changed = applyPatch(doc, patch);
      if (changed) writeKeepingBackup(file, renderDoc(doc));
      return this.publish();
    });
  }

  updateApiKey(key: string | null): Promise<CodexView> {
    return this.serial(async () => {
      const file = path.join(await this.dir(), "auth.json");
      const auth = readJsonObject(file);
      if (auth.state === "unreadable")
        throw new ApiError(ERRORS.codexAuthUnreadable);
      const next = { ...(auth.state === "ok" ? auth.value : {}) };
      if (key === null) delete next.OPENAI_API_KEY;
      else next.OPENAI_API_KEY = key;
      if (key !== null || auth.state === "ok")
        writeKeepingBackup(file, `${JSON.stringify(next, null, 2)}\n`, 0o600);
      return this.publish();
    });
  }

  private async publish(): Promise<CodexView> {
    const view = await this.view();
    this.d.events.publish("codex.changed", view);
    return view;
  }
}

/** 把改动落到文档上；改不了的写法报 40906，删正在用的 provider 报 40907。回有没有改 */
export function applyPatch(doc: TomlDoc, patch: CodexPatch): boolean {
  let changed = false;
  const set = (
    table: string[],
    key: string,
    value: Scalar | null | undefined,
  ) => {
    if (value === undefined) return;
    try {
      changed = setValue(doc, table, key, value) || changed;
    } catch (e) {
      if (e instanceof ComplexValueError)
        throw new ApiError(ERRORS.codexLocked, { key: e.key });
      throw e;
    }
  };
  for (const [name, key] of Object.entries(TOP))
    set([], key, patch[name as keyof typeof TOP]);
  for (const p of patch.providers ?? [])
    for (const [name, key] of Object.entries(PROVIDER))
      set([PROVIDERS, p.id], key, p[name as keyof typeof PROVIDER]);
  for (const id of patch.removeProviders ?? []) {
    if (getValue(doc, [], TOP.modelProvider) === id)
      throw new ApiError(ERRORS.codexProviderInUse, { id });
    changed = removeTables(doc, [PROVIDERS, id]) || changed;
  }
  return changed;
}
