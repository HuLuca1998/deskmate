import assert from "node:assert/strict";
import { test } from "node:test";
import { type CodexView, EFFORTS } from "../../../../../server/src/contract/codex.ts";
import {
  activeProviderOf,
  buildCorePatch,
  buildProviderPatch,
  canDeleteProvider,
  codexNeedsAttention,
  coreDraftFrom,
  effortOptionsFor,
  isLocked,
  providerDraftFrom,
  splitModels,
  tildeDir,
  validateApiKeyInput,
  validateCoreDraft,
  validateProviderDraft,
} from "./codex-view.ts";

function sample(overrides: Partial<CodexView> = {}): CodexView {
  return {
    dir: "/Users/alice/.codex",
    config: "ok",
    auth: "ok",
    model: "sample-pro",
    modelProvider: "proxy",
    reasoningEffort: "medium",
    modelCatalogJson: "catalog.json",
    locked: [],
    providers: [
      {
        id: "proxy",
        name: "Proxy",
        baseUrl: "https://proxy.example.com/v1",
        wireApi: "responses",
        supportsWebsockets: false,
        authCommand: true,
      },
      {
        id: "local",
        name: "Local",
        baseUrl: "http://127.0.0.1:8080/v1",
        wireApi: "chat",
        authCommand: false,
      },
    ],
    catalog: { source: "catalog", state: "ok" },
    models: [
      {
        slug: "sample-pro",
        name: "Sample Pro",
        efforts: ["low", "medium", "high"],
        defaultEffort: "medium",
        hidden: false,
      },
      {
        slug: "sample-mini",
        name: "Sample Mini",
        efforts: [],
        hidden: false,
      },
      {
        slug: "sample-legacy",
        name: "Sample Legacy",
        efforts: ["low"],
        hidden: true,
      },
    ],
    apiKey: { set: true, tail: "7f3a" },
    chatgpt: false,
    envApiKey: false,
    ...overrides,
  };
}

test("tildeDir 只替换 /Users/<name> 前缀，别的路径不动", () => {
  assert.equal(tildeDir("/Users/alice/.codex"), "~/.codex");
  assert.equal(tildeDir("/Users/alice"), "~");
  assert.equal(tildeDir("/tmp/codex-home"), "/tmp/codex-home");
});

test("effortOptionsFor 优先用模型自带的 efforts，缺失时退回 EFFORTS，并保留自定义当前值", () => {
  const v = sample();
  assert.deepEqual(effortOptionsFor(v.models, "sample-pro", "medium"), {
    options: ["low", "medium", "high"],
    defaultEffort: "medium",
    fromModel: true,
  });
  assert.deepEqual(effortOptionsFor(v.models, "sample-mini"), {
    options: [...EFFORTS],
    defaultEffort: undefined,
    fromModel: false,
  });
  assert.deepEqual(effortOptionsFor(v.models, "sample-pro", "ultra"), {
    options: ["low", "medium", "high", "ultra"],
    defaultEffort: "medium",
    fromModel: true,
  });
  assert.deepEqual(effortOptionsFor([], "unknown-model", "high"), {
    options: [...EFFORTS],
    defaultEffort: undefined,
    fromModel: false,
  });
});

test("splitModels 把可见与隐藏模型分开", () => {
  const { visible, hidden } = splitModels(sample().models);
  assert.deepEqual(
    visible.map((m) => m.slug),
    ["sample-pro", "sample-mini"],
  );
  assert.deepEqual(
    hidden.map((m) => m.slug),
    ["sample-legacy"],
  );
});

test("buildCorePatch 只发改动项、清空转 null、锁定项跳过、没改返回 undefined", () => {
  const v = sample({ locked: ["model"] });
  const draft = coreDraftFrom(v);
  assert.equal(buildCorePatch(v, draft), undefined);

  const edited = {
    ...draft,
    model: "ignored-because-locked",
    modelProvider: "",
    reasoningEffort: "high",
    modelCatalogJson: "  next.json  ",
  };
  assert.deepEqual(buildCorePatch(v, edited), {
    modelProvider: null,
    reasoningEffort: "high",
    modelCatalogJson: "next.json",
  });
  assert.equal(isLocked(v, "model"), true);
  assert.equal(isLocked(v, "reasoningEffort"), false);
});

test("validateCoreDraft 拦住控制字符、非法 providerId 与非法 effort，放过锁定字段", () => {
  const v = sample({ locked: ["model"] });
  assert.deepEqual(
    validateCoreDraft(v, {
      model: "bad\nline",
      modelProvider: "has space",
      reasoningEffort: "HIGH!",
      modelCatalogJson: "ok/path.json",
    }),
    { modelProvider: "invalid", reasoningEffort: "invalid" },
  );
  assert.deepEqual(validateCoreDraft(sample(), coreDraftFrom(sample())), {});
});

test("canDeleteProvider 与 activeProviderOf：正在用的服务商或 config 不可读时禁删", () => {
  const v = sample();
  assert.equal(activeProviderOf(v)?.id, "proxy");
  assert.equal(activeProviderOf(v, "local")?.id, "local");
  assert.equal(canDeleteProvider(v, "proxy"), false);
  assert.equal(canDeleteProvider(v, "local"), true);
  assert.equal(canDeleteProvider(sample({ config: "unreadable" }), "local"), false);
  assert.equal(canDeleteProvider(undefined, "local"), false);
});

test("codexNeedsAttention 在文件损坏或有锁定字段时亮起", () => {
  assert.equal(codexNeedsAttention(sample()), false);
  assert.equal(codexNeedsAttention(sample({ config: "missing", auth: "missing" })), false);
  assert.equal(codexNeedsAttention(sample({ config: "unreadable" })), true);
  assert.equal(codexNeedsAttention(sample({ auth: "unreadable" })), true);
  assert.equal(codexNeedsAttention(sample({ locked: ["model"] })), true);
});

test("validateProviderDraft 校验 id、重名、url 与新建非空约束", () => {
  const existing = ["proxy", "local"];
  assert.deepEqual(validateProviderDraft(providerDraftFrom(), existing, true), { id: "required", form: "empty" });
  assert.deepEqual(
    validateProviderDraft(
      { id: "proxy", name: "Dup", baseUrl: "https://a.com", wireApi: "", supportsWebsockets: "" },
      existing,
      true,
    ),
    { id: "duplicate" },
  );
  assert.deepEqual(
    validateProviderDraft(
      { id: "bad id!", name: "Ok", baseUrl: "ftp://x.com", wireApi: "", supportsWebsockets: "" },
      existing,
      true,
    ),
    { id: "invalid", baseUrl: "invalid" },
  );
  assert.deepEqual(
    validateProviderDraft(
      { id: "custom_1-a", name: "", baseUrl: "http://127.0.0.1:9000/v1", wireApi: "chat", supportsWebsockets: "off" },
      existing,
      true,
    ),
    {},
  );
  // 编辑已有服务商允许不改属性（由 buildProviderPatch 判无变更）且不算重名
  assert.deepEqual(validateProviderDraft(providerDraftFrom(sample().providers[0]), existing, false), {});
});

test("buildProviderPatch 精确生成增删改补丁，保持 supportsWebsockets 三态", () => {
  const proxy = sample().providers[0];
  assert.ok(proxy);
  assert.equal(buildProviderPatch(providerDraftFrom(proxy), proxy), undefined);

  // 清空 name、切回默认 supportsWebsockets、改 wireApi
  assert.deepEqual(
    buildProviderPatch(
      {
        id: "proxy",
        name: "",
        baseUrl: "https://proxy.example.com/v1",
        wireApi: "chat",
        supportsWebsockets: "",
      },
      proxy,
    ),
    {
      id: "proxy",
      name: null,
      wireApi: "chat",
      supportsWebsockets: null,
    },
  );

  // 新建服务商只带填写的项
  assert.deepEqual(
    buildProviderPatch({
      id: "fresh",
      name: "Fresh",
      baseUrl: "https://api.example.com/v1",
      wireApi: "",
      supportsWebsockets: "on",
    }),
    {
      id: "fresh",
      name: "Fresh",
      baseUrl: "https://api.example.com/v1",
      supportsWebsockets: true,
    },
  );
});

test("validateApiKeyInput 拦截空值与控制字符，放行合法密钥", () => {
  assert.equal(validateApiKeyInput("   "), "empty");
  assert.equal(validateApiKeyInput("sk-abc\ndef"), "invalid");
  assert.equal(validateApiKeyInput("  sk-valid-key-123456  "), undefined);
});
