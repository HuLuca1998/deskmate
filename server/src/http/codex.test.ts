import assert from "node:assert/strict";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { readEnvelope } from "../contract/api/envelope.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { readCodex } from "../contract/codex.ts";
import { codexApi } from "../modules/codex/api.ts";
import { CodexService } from "../modules/codex/service.ts";
import { EventHub } from "./events-hub.ts";
import { Router } from "./router.ts";
import { createApiServer, listen } from "./server.ts";

/** Codex 设置的接口（product.md 第 92 条）：起一个真的本机服务，只挂这个模块，对着临时目录真读真写 */
const TOKEN = "c".repeat(32);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "dm-codex-http-"));
fs.mkdirSync(path.join(home, ".codex"));
fs.writeFileSync(
  path.join(home, ".codex", "config.toml"),
  'model_provider = "p"\n\n[model_providers.p]\nname = "p"\n',
);
const events = new EventHub();
const router = new Router();
router.addAll(
  codexApi(new CodexService({ home, env: async () => ({}), events })),
);
let server: http.Server;
let base = "";

before(async () => {
  server = createApiServer({ token: TOKEN, router, events });
  base = `http://127.0.0.1:${await listen(server)}`;
});
after(() => server.close());

async function call(route: { method: string; path: string }, body?: unknown) {
  const res = await fetch(base + route.path, {
    method: route.method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, env: readEnvelope(await res.json()) };
}

test("Codex 接口：读得到、改得了，回来的形状界面读得懂", async () => {
  const got = await call(ROUTES.codexGet);
  assert.equal(got.env?.code, 0);
  assert.equal(readCodex(got.env?.data)?.modelProvider, "p");
  const set = await call(ROUTES.codexUpdateConfig, {
    model: "m",
    reasoningEffort: "low",
  });
  assert.equal(set.env?.code, 0);
  assert.deepEqual(
    [
      readCodex(set.env?.data)?.model,
      readCodex(set.env?.data)?.reasoningEffort,
    ],
    ["m", "low"],
  );
  const key = await call(ROUTES.codexUpdateApiKey, { key: "sk-test" });
  assert.equal(readCodex(key.env?.data)?.apiKey.set, true);
});

test("Codex 接口：坏输入 40001（空改动、坏地址、坏名字），删正在用的 provider 409", async () => {
  for (const body of [
    {},
    { providers: [{ id: "p", baseUrl: "ftp://x" }] },
    { removeProviders: ["a b"] },
    { model: "" },
  ]) {
    const r = await call(ROUTES.codexUpdateConfig, body);
    assert.deepEqual(
      [r.status, r.env?.code, r.env?.params],
      [400, 40001, { field: "config" }],
      JSON.stringify(body),
    );
  }
  const key = await call(ROUTES.codexUpdateApiKey, { key: "a\nb" });
  assert.deepEqual([key.status, key.env?.code], [400, 40001]);
  const inUse = await call(ROUTES.codexUpdateConfig, {
    removeProviders: ["p"],
  });
  assert.deepEqual(
    [inUse.status, inUse.env?.code, inUse.env?.params],
    [409, 40907, { id: "p" }],
  );
});

test("Codex 接口：config.toml 读不了（原处是个文件夹）回 40911 带路径，不是「内部出错了」，也不去动它", async () => {
  const file = path.join(home, ".codex", "config.toml");
  const text = fs.readFileSync(file, "utf8");
  const bak = () =>
    fs.existsSync(`${file}.bak`)
      ? fs.readFileSync(`${file}.bak`, "utf8")
      : undefined;
  const before = bak();
  fs.rmSync(file);
  fs.mkdirSync(file);
  try {
    const r = await call(ROUTES.codexUpdateConfig, { model: "m2" });
    assert.deepEqual(
      [r.status, r.env?.code, r.env?.msg, r.env?.params],
      [409, 40911, "err.codex.configUnreadable", { path: file }],
    );
    assert.ok(fs.statSync(file).isDirectory(), "没有去覆盖它");
    assert.equal(bak(), before, "备份也没动");
  } finally {
    fs.rmSync(file, { recursive: true });
    fs.writeFileSync(file, text);
  }
  // 文件回来了照常能改
  const ok = await call(ROUTES.codexUpdateConfig, { model: "m2" });
  assert.equal(readCodex(ok.env?.data)?.model, "m2");
});
