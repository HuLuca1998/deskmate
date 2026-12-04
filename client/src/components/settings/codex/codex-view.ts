import {
  type CodexModel,
  type CodexPatch,
  type CodexProvider,
  type CodexProviderPatch,
  type CodexView,
  EFFORTS,
} from "../../../../../server/src/contract/codex.ts";

/**
 * Codex 设置页的纯逻辑（product.md 第 92 条）：
 * 草稿构建、差异补丁生成、字段校验、思考强度候选计算与状态推导。
 * 规则与 server/src/contract/codex.ts 保持一致，测试直接喂数跑。
 */

export type CoreField = "model" | "modelProvider" | "reasoningEffort" | "modelCatalogJson";

export interface CoreDraft {
  model: string;
  modelProvider: string;
  reasoningEffort: string;
  modelCatalogJson: string;
}

export type WireApiChoice = "" | "responses" | "chat";
export type TriBoolChoice = "" | "on" | "off";

export interface ProviderDraft {
  id: string;
  name: string;
  baseUrl: string;
  wireApi: WireApiChoice;
  supportsWebsockets: TriBoolChoice;
}

export type ProviderFieldError = "required" | "invalid" | "duplicate" | "empty";

export interface EffortOptions {
  options: string[];
  defaultEffort?: string;
  fromModel: boolean;
}

const PROVIDER_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const EFFORT_RE = /^[a-z]{1,20}$/;
const URL_RE = /^https?:\/\/[^\s/]+/;

/** 单行合法文本：不含控制字符且在长度上限内（与 contract/codex.ts 的 text 一致） */
export function isValidSingleLine(value: string, max: number): boolean {
  if (value.length === 0 || value.length > max) return false;
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

/** provider id 只能是字母、数字、下划线和连字符（1~64 位） */
export function isValidProviderId(value: string): boolean {
  return PROVIDER_ID_RE.test(value);
}

/** base_url 需为合法 http(s) 地址 */
export function isValidBaseUrl(value: string): boolean {
  return isValidSingleLine(value, 2000) && URL_RE.test(value);
}

/** 思考强度需为 1~20 位小写字母 */
export function isValidEffort(value: string): boolean {
  return EFFORT_RE.test(value);
}

/** 家目录缩写成 ~（仅用于界面展示，复制仍用原路径） */
export function tildeDir(dir: string): string {
  return dir.replace(/^\/Users\/[^/]+(?=\/|$)/, "~");
}

/** 某项顶层配置是否因为写法复杂被锁定 */
export function isLocked(codex: CodexView | undefined, field: CoreField): boolean {
  return codex?.locked.includes(field) ?? false;
}

/** 查找当前使用的服务商（可传入草稿里的 providerId 覆盖） */
export function activeProviderOf(codex: CodexView | undefined, providerId?: string): CodexProvider | undefined {
  const id = providerId ?? codex?.modelProvider;
  if (!id) return undefined;
  return codex?.providers.find((p) => p.id === id);
}

/** 正在用的服务商或 config.toml 无法读取时不允许删除 */
export function canDeleteProvider(codex: CodexView | undefined, id: string): boolean {
  if (!codex || codex.config === "unreadable") return false;
  return codex.modelProvider !== id;
}

/** 侧边栏提示点：文件损坏或有锁定字段时提醒主人留意 */
export function codexNeedsAttention(codex: CodexView | undefined): boolean {
  if (!codex) return false;
  return codex.config === "unreadable" || codex.auth === "unreadable" || codex.locked.length > 0;
}

/** 模型表按可见与隐藏分开，隐藏模型仍可按需选用 */
export function splitModels(models: readonly CodexModel[]): {
  visible: CodexModel[];
  hidden: CodexModel[];
} {
  const visible: CodexModel[] = [];
  const hidden: CodexModel[] = [];
  for (const m of models) {
    if (m.hidden) hidden.push(m);
    else visible.push(m);
  }
  return { visible, hidden };
}

/**
 * 当前可选的思考强度：优先用当前模型声明的 efforts，没有则退回 contract 的 EFFORTS；
 * 若当前值不在列表里（比如自定义的新档位或刚切换了模型），保留它以免被界面悄悄吞掉。
 */
export function effortOptionsFor(
  models: readonly CodexModel[],
  modelSlug: string | undefined,
  currentEffort?: string,
): EffortOptions {
  const slug = modelSlug?.trim();
  const matched = slug ? models.find((m) => m.slug === slug) : undefined;
  const fromModel = Boolean(matched && matched.efforts.length > 0);
  const base = fromModel && matched ? [...matched.efforts] : [...EFFORTS];
  const cur = currentEffort?.trim();
  if (cur && !base.includes(cur)) base.push(cur);
  return {
    options: base,
    defaultEffort: matched?.defaultEffort,
    fromModel,
  };
}

/** 从后端视图初始化核心配置草稿 */
export function coreDraftFrom(codex: CodexView | undefined): CoreDraft {
  return {
    model: codex?.model ?? "",
    modelProvider: codex?.modelProvider ?? "",
    reasoningEffort: codex?.reasoningEffort ?? "",
    modelCatalogJson: codex?.modelCatalogJson ?? "",
  };
}

/** 校验核心配置草稿（跳过锁定字段） */
export function validateCoreDraft(
  codex: CodexView | undefined,
  draft: CoreDraft,
): Partial<Record<CoreField, "invalid">> {
  const errors: Partial<Record<CoreField, "invalid">> = {};
  const model = draft.model.trim();
  if (!isLocked(codex, "model") && model && !isValidSingleLine(model, 200)) errors.model = "invalid";

  const provider = draft.modelProvider.trim();
  if (!isLocked(codex, "modelProvider") && provider && !isValidProviderId(provider)) errors.modelProvider = "invalid";

  const effort = draft.reasoningEffort.trim();
  if (!isLocked(codex, "reasoningEffort") && effort && !isValidEffort(effort)) errors.reasoningEffort = "invalid";

  const catalog = draft.modelCatalogJson.trim();
  if (!isLocked(codex, "modelCatalogJson") && catalog && !isValidSingleLine(catalog, 1000))
    errors.modelCatalogJson = "invalid";

  return errors;
}

/** 对比草稿与当前视图，只产出变动的顶层字段；清空已有值记为 null；没变返回 undefined */
export function buildCorePatch(codex: CodexView | undefined, draft: CoreDraft): CodexPatch | undefined {
  if (!codex) return undefined;
  const patch: CodexPatch = {};
  const fields: readonly CoreField[] = ["model", "modelProvider", "reasoningEffort", "modelCatalogJson"];
  for (const field of fields) {
    if (isLocked(codex, field)) continue;
    const prev = codex[field] ?? "";
    const next = draft[field].trim();
    if (next === prev) continue;
    patch[field] = next === "" ? null : next;
  }
  return Object.keys(patch).length > 0 ? patch : undefined;
}

/** 从服务商视图构造编辑草稿（新建时传 undefined） */
export function providerDraftFrom(provider?: CodexProvider): ProviderDraft {
  const wireApi: WireApiChoice =
    provider?.wireApi === "responses" || provider?.wireApi === "chat" ? provider.wireApi : "";
  const supportsWebsockets: TriBoolChoice =
    provider?.supportsWebsockets === true ? "on" : provider?.supportsWebsockets === false ? "off" : "";
  return {
    id: provider?.id ?? "",
    name: provider?.name ?? "",
    baseUrl: provider?.baseUrl ?? "",
    wireApi,
    supportsWebsockets,
  };
}

/** 校验服务商表单：id 格式与重名、name 单行、baseUrl 协议、新建时至少填一项属性 */
export function validateProviderDraft(
  draft: ProviderDraft,
  existingIds: readonly string[],
  isNew: boolean,
): Partial<Record<"id" | "name" | "baseUrl" | "form", ProviderFieldError>> {
  const errors: Partial<Record<"id" | "name" | "baseUrl" | "form", ProviderFieldError>> = {};
  const id = draft.id.trim();
  if (!id) errors.id = "required";
  else if (!isValidProviderId(id)) errors.id = "invalid";
  else if (isNew && existingIds.includes(id)) errors.id = "duplicate";

  const name = draft.name.trim();
  if (name && !isValidSingleLine(name, 200)) errors.name = "invalid";

  const baseUrl = draft.baseUrl.trim();
  if (baseUrl && !isValidBaseUrl(baseUrl)) errors.baseUrl = "invalid";

  if (isNew && !name && !baseUrl && !draft.wireApi && !draft.supportsWebsockets) {
    errors.form = "empty";
  }
  return errors;
}

/** 生成服务商补丁：仅包含变动字段（清空原值给 null），无变化返回 undefined */
export function buildProviderPatch(draft: ProviderDraft, original?: CodexProvider): CodexProviderPatch | undefined {
  const id = original ? original.id : draft.id.trim();
  if (!isValidProviderId(id)) return undefined;

  const patch: CodexProviderPatch = { id };
  let changed = false;

  const nextName = draft.name.trim();
  const prevName = original?.name ?? "";
  if (nextName !== prevName) {
    patch.name = nextName === "" ? null : nextName;
    changed = true;
  }

  const nextUrl = draft.baseUrl.trim();
  const prevUrl = original?.baseUrl ?? "";
  if (nextUrl !== prevUrl) {
    patch.baseUrl = nextUrl === "" ? null : nextUrl;
    changed = true;
  }

  const prevWire = original?.wireApi === "responses" || original?.wireApi === "chat" ? original.wireApi : "";
  if (draft.wireApi !== prevWire) {
    patch.wireApi = draft.wireApi === "" ? null : draft.wireApi;
    changed = true;
  }

  const nextWs = draft.supportsWebsockets === "on" ? true : draft.supportsWebsockets === "off" ? false : undefined;
  if (nextWs !== original?.supportsWebsockets) {
    patch.supportsWebsockets = nextWs ?? null;
    changed = true;
  }

  return changed ? patch : undefined;
}

/** 校验新填入的 API Key（去首尾空白后不能为空且不能含控制字符） */
export function validateApiKeyInput(raw: string): "empty" | "invalid" | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (!isValidSingleLine(trimmed, 1000)) return "invalid";
  return undefined;
}
