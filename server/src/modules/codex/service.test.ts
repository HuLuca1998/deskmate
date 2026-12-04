import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ApiError } from "../../contract/api/errors.ts";
import { readCodex } from "../../contract/codex.ts";
import { CodexService } from "./service.ts";

const CONFIG = `model = "m-1" # 注释留着
model_provider = "proxy"
model_catalog_json = "catalog.json"
notify = ["/bin/x", "turn-ended"]

[model_providers.proxy]
name = "proxy"
base_url = "https://example.invalid/v1"
wire_api = "responses"
supports_websockets = false

[model_providers.proxy.auth]
command = "/usr/bin/true"

[model_providers.old]
name = "old"

[projects."/a"]
trust_level = "trusted"
`;

const CATALOG = {
  models: [
    {
      slug: "m-1",
      display_name: "M One",
      default_reasoning_level: "medium",
      supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }],
      visibility: "list",
    },
    { slug: "m-2", visibility: "hide" },
    { display_name: "没有 slug 的丢掉" },
  ],
};

function setup(env: Record<string, string> = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dm-codex-"));
  const dir = path.join(home, ".codex");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "config.toml"), CONFIG);
  fs.writeFileSync(path.join(dir, "catalog.json"), JSON.stringify(CATALOG));
  const events: unknown[] = [];
  const service = new CodexService({
    home,
    env: async () => env,
    events: { publish: (_t, p) => events.push(p) },
  });
  return { home, dir, service, events };
}

const code = (e: unknown) => (e instanceof ApiError ? e.def.code : e);

test("读：几项设置、provider（带不带 auth 命令）、相对路径的模型表、密钥只露够长的末尾", async () => {
  const { dir, service } = setup();
  fs.writeFileSync(
    path.join(dir, "auth.json"),
    JSON.stringify({ OPENAI_API_KEY: "short", tokens: { a: 1 } }),
  );
  const v = readCodex(await service.view());
  assert.ok(v, "形状对得上契约");
  assert.equal(v?.dir, dir);
  assert.deepEqual([v?.config, v?.auth], ["ok", "ok"]);
  assert.deepEqual(
    [v?.model, v?.modelProvider, v?.reasoningEffort],
    ["m-1", "proxy", undefined],
  );
  assert.deepEqual(v?.providers, [
    {
      id: "proxy",
      name: "proxy",
      baseUrl: "https://example.invalid/v1",
      wireApi: "responses",
      supportsWebsockets: false,
      authCommand: true,
    },
    { id: "old", name: "old", authCommand: false },
  ]);
  assert.deepEqual(v?.catalog, { source: "catalog", state: "ok" });
  assert.deepEqual(v?.models, [
    {
      slug: "m-1",
      name: "M One",
      efforts: ["low", "high"],
      defaultEffort: "medium",
      hidden: false,
    },
    { slug: "m-2", efforts: [], hidden: true },
  ]);
  assert.deepEqual(v?.apiKey, { set: true });
  assert.equal(v?.chatgpt, true);
  fs.writeFileSync(
    path.join(dir, "auth.json"),
    JSON.stringify({ OPENAI_API_KEY: "sk-abcdefghijklmnop1234" }),
  );
  assert.deepEqual((await service.view()).apiKey, { set: true, tail: "1234" });
});

test("CODEX_HOME 跟主人 shell 走；没设模型表读 codex 的缓存；什么都没有也能读", async () => {
  const { home } = setup();
  const other = path.join(home, "elsewhere");
  fs.mkdirSync(other);
  fs.writeFileSync(
    path.join(other, "models_cache.json"),
    JSON.stringify(CATALOG),
  );
  const service = new CodexService({
    home,
    env: async () => ({ CODEX_HOME: "~/elsewhere", OPENAI_API_KEY: "x" }),
    events: { publish: () => undefined },
  });
  const v = await service.view();
  assert.equal(v.dir, other);
  assert.deepEqual(
    [v.config, v.auth, v.envApiKey],
    ["missing", "missing", true],
  );
  assert.deepEqual(v.catalog, { source: "cache", state: "ok" });
  assert.equal(v.models.length, 2);
  fs.rmSync(path.join(other, "models_cache.json"));
  assert.deepEqual((await service.view()).catalog, {
    source: "none",
    state: "missing",
  });
});

test("改设置：只动那几行，别的一字不差；留 .bak；软链写到真身；推送一次", async () => {
  const { home, dir, service, events } = setup();
  const real = path.join(home, "dotfiles-config.toml");
  fs.renameSync(path.join(dir, "config.toml"), real);
  fs.symlinkSync(real, path.join(dir, "config.toml"));
  const v = await service.updateConfig({
    model: "m-2",
    reasoningEffort: "high",
    providers: [
      { id: "proxy", supportsWebsockets: true },
      { id: "fresh", name: "Fresh", baseUrl: "https://x.invalid" },
    ],
    removeProviders: ["old"],
  });
  assert.equal(
    fs.lstatSync(path.join(dir, "config.toml")).isSymbolicLink(),
    true,
    "软链还是软链",
  );
  const want = CONFIG.replace('model = "m-1"', 'model = "m-2"')
    .replace(
      '"turn-ended"]\n',
      '"turn-ended"]\nmodel_reasoning_effort = "high"\n',
    )
    .replace("supports_websockets = false", "supports_websockets = true")
    .replace('[model_providers.old]\nname = "old"\n\n', "")
    .concat(
      '\n[model_providers.fresh]\nname = "Fresh"\nbase_url = "https://x.invalid"\n',
    );
  assert.equal(fs.readFileSync(real, "utf8"), want);
  assert.equal(
    fs.readFileSync(path.join(dir, "config.toml.bak"), "utf8"),
    CONFIG,
  );
  assert.deepEqual([v.model, v.reasoningEffort], ["m-2", "high"]);
  assert.equal(events.length, 1);
  // 什么都没变：不写文件（.bak 还是上一次的），照样推送
  fs.rmSync(path.join(dir, "config.toml.bak"));
  await service.updateConfig({ model: "m-2" });
  assert.equal(fs.existsSync(path.join(dir, "config.toml.bak")), false);
});

test("改不了的写法报 40906、删正在用的 provider 报 40907，文件都不动", async () => {
  const { dir, service } = setup();
  const file = path.join(dir, "config.toml");
  fs.writeFileSync(
    file,
    CONFIG.replace('model = "m-1" # 注释留着', 'model = """\nm-1"""'),
  );
  const before = fs.readFileSync(file, "utf8");
  assert.deepEqual((await service.view()).locked, ["model"]);
  await assert.rejects(
    service.updateConfig({ model: "x", modelProvider: "old" }),
    (e) => code(e) === 40906,
  );
  await assert.rejects(
    service.updateConfig({ removeProviders: ["proxy"] }),
    (e) => code(e) === 40907,
  );
  assert.equal(fs.readFileSync(file, "utf8"), before);
  // 同一次里先换走再删就可以
  await service.updateConfig({
    modelProvider: "old",
    removeProviders: ["proxy"],
  });
  assert.equal(
    fs.readFileSync(file, "utf8").includes("model_providers.proxy"),
    false,
  );
});

test("密钥：只动 OPENAI_API_KEY，别的字段留着；新文件 0600；读不懂的 auth.json 报 40908 不覆盖", async () => {
  const { dir, service } = setup();
  const file = path.join(dir, "auth.json");
  await service.updateApiKey("sk-new");
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
    OPENAI_API_KEY: "sk-new",
  });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  fs.writeFileSync(
    file,
    JSON.stringify({ OPENAI_API_KEY: "a", tokens: { id: "t" } }),
  );
  await service.updateApiKey(null);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
    tokens: { id: "t" },
  });
  assert.deepEqual(JSON.parse(fs.readFileSync(`${file}.bak`, "utf8")), {
    OPENAI_API_KEY: "a",
    tokens: { id: "t" },
  });
  fs.writeFileSync(file, "{ broken");
  await assert.rejects(service.updateApiKey("sk-x"), (e) => code(e) === 40908);
  assert.equal(fs.readFileSync(file, "utf8"), "{ broken");
});
