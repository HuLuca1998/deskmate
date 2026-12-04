import {
  arr,
  bool,
  isRec,
  lit,
  nullable,
  type Out,
  obj,
  opt,
  type Shape,
  str,
} from "./chat/shape.ts";

/**
 * Codex 设置页（product.md 第 92 条）：读和改主人电脑上 codex 自己的 `config.toml`、`auth.json`。
 * 只管这几项：model、model_provider、model_reasoning_effort、model_catalog_json、
 * `[model_providers.<名字>]` 的 name / base_url / wire_api / supports_websockets，和 auth.json 的 OPENAI_API_KEY。
 */

/**
 * 思考强度：没有模型表时界面给的几档；收的时候不卡死这张表（模型表里还会有新档，比如 ultra），
 * 只要是一个小写的词
 */
export const EFFORTS = ["minimal", "low", "medium", "high", "xhigh"] as const;
const effort: Shape<string> = (v) =>
  typeof v === "string" && /^[a-z]{1,20}$/.test(v) ? v : undefined;
export const WIRE_APIS = ["responses", "chat"] as const;

/** 一行字：不空、不带换行和控制字符 */
const text =
  (max: number): Shape<string> =>
  (v) =>
    typeof v === "string" &&
    v.length > 0 &&
    v.length <= max &&
    ![...v].some((c) => (c.codePointAt(0) ?? 0) < 0x20 || c === "\u007f")
      ? v
      : undefined;
/** provider 的名字当表名用：只收裸键能写的字 */
const providerId: Shape<string> = (v) =>
  typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : undefined;
const url: Shape<string> = (v) => {
  const s = text(2000)(v);
  return s && /^https?:\/\/[^\s/]+/.test(s) ? s : undefined;
};

/** 文件的状态：好的、没有、在但读不了（不是合法 JSON 之类，这时不去覆盖它） */
export const FILE_STATES = ["ok", "missing", "unreadable"] as const;
/** 模型表从哪来：config 里 model_catalog_json 指的文件，或 codex 自己的缓存 models_cache.json */
export const CATALOG_SOURCES = ["catalog", "cache", "none"] as const;

const provider = obj({
  id: providerId,
  name: opt(str(200)),
  baseUrl: opt(str(2000)),
  wireApi: opt(str(50)),
  supportsWebsockets: opt(bool),
  /** 有 `[model_providers.<名字>.auth]`：密钥由命令取，不看 OPENAI_API_KEY */
  authCommand: bool,
});
export type CodexProvider = Out<typeof provider>;

const model = obj({
  slug: str(200),
  name: opt(str(200)),
  /** 这个模型支持的思考强度 */
  efforts: (raw: unknown) => arr(str(50), 20)(raw) ?? [],
  defaultEffort: opt(str(50)),
  /** 目录里标了 visibility = hide 的 */
  hidden: bool,
});
export type CodexModel = Out<typeof model>;

export const readCodex = obj({
  /** CODEX_HOME，没设就是 ~/.codex */
  dir: str(),
  config: lit(FILE_STATES),
  auth: lit(FILE_STATES),
  model: opt(str(200)),
  modelProvider: opt(str(200)),
  reasoningEffort: opt(str(50)),
  modelCatalogJson: opt(str(1000)),
  /** 这几项在文件里不是简单写法（多行之类），这里改不了 */
  locked: (raw: unknown) => arr(str(100), 20)(raw) ?? [],
  providers: (raw: unknown) => arr(provider, 50)(raw) ?? [],
  catalog: obj({ source: lit(CATALOG_SOURCES), state: lit(FILE_STATES) }),
  models: (raw: unknown) => arr(model, 500)(raw) ?? [],
  /** auth.json 的 OPENAI_API_KEY：只给有没有和末尾几位（够长才给） */
  apiKey: obj({ set: bool, tail: opt(str(8)) }),
  /** auth.json 里有 ChatGPT 账号登录（tokens） */
  chatgpt: bool,
  /** 主人的 shell 里设了 OPENAI_API_KEY */
  envApiKey: bool,
});
export type CodexView = Out<typeof readCodex>;

/**
 * 改动用的对象：给了的字段坏了整个不认（obj 的可选字段坏了只丢那一项，
 * 改设置时那样会悄悄少改一项）
 */
function strictObj<S extends Parameters<typeof obj>[0]>(spec: S) {
  const shape = obj(spec);
  return (v: unknown) => {
    const got = shape(v) as Record<string, unknown> | undefined;
    if (!got || !isRec(v)) return undefined;
    for (const k of Object.keys(spec))
      if (v[k] !== undefined && got[k] === undefined) return undefined;
    return got as ReturnType<typeof shape>;
  };
}

const providerPatch = strictObj({
  id: providerId,
  name: opt(nullable(text(200))),
  baseUrl: opt(nullable(url)),
  wireApi: opt(nullable(lit(WIRE_APIS))),
  supportsWebsockets: opt(nullable(bool)),
});
export type CodexProviderPatch = Out<typeof providerPatch>;

const patch = strictObj({
  /** null 是从文件里删掉这一项（回到 codex 的默认） */
  model: opt(nullable(text(200))),
  modelProvider: opt(nullable(providerId)),
  reasoningEffort: opt(nullable(effort)),
  modelCatalogJson: opt(nullable(text(1000))),
  /** 新加或改的 provider：给了的字段才改 */
  providers: opt(arr(providerPatch, 20, true)),
  removeProviders: opt(arr(providerId, 20, true)),
});
export type CodexPatch = Out<typeof patch>;

/** updateConfig 的输入：至少改一项 */
export function readCodexPatch(raw: unknown): CodexPatch | undefined {
  const got = patch(raw);
  return got && Object.keys(got).length > 0 ? got : undefined;
}

/** updateApiKey 的输入：key 为 null 是删掉 */
export function readApiKey(raw: unknown): { key: string | null } | undefined {
  if (!isRec(raw)) return undefined;
  const key = nullable(text(1000))(raw.key);
  return key === undefined ? undefined : { key };
}
