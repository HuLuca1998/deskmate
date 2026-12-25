import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { varNameOk } from "../../contract/chat/project-vars.ts";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import type { Vault } from "../mcp/secrets.ts";
import { setup, until } from "../sessions/harness.test.ts";
import { ProjectService } from "./service.ts";
import { VarValues, varsPrompt } from "./vars.ts";

/**
 * 项目环境变量（adr-031 §2，product.md 第 147 条）：值像 GitHub 仓库密钥——填进来就加密另存，
 * 列表、推送、项目存盘里都没有值；起 agent 进程时才解开放进环境，系统提示词只有名字和用途。
 */

const SECRET = "sk-test-0123456789abcdef";

/** 假的钥匙串：倒过来再加前缀，存盘里看不到原文；「bad:」开头的解不开 */
const vault: Vault = {
  seal: async (t) => `rev:${[...t].reverse().join("")}`,
  open: async (s) =>
    s.startsWith("rev:") ? [...s.slice(4)].reverse().join("") : undefined,
};

function fixture(v: Vault = vault) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vars-"));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "vars-proj-"));
  const events = new EventHub();
  const pushed: unknown[] = [];
  events.subscribe((e) => pushed.push(e.payload));
  const values = new VarValues(new JsonFile(root, "secrets.json"), v);
  const service = new ProjectService(
    new JsonFile(root, "projects.json"),
    events,
    {
      pickFolder: async () => work,
      reveal: () => {},
      onRemoved: () => {},
      values,
    },
  );
  return { root, service, pushed, values };
}

const everything = (f: ReturnType<typeof fixture>) => {
  f.service.flush();
  return [
    JSON.stringify(f.service.list()),
    JSON.stringify(f.pushed),
    fs.readFileSync(path.join(f.root, "projects.json"), "utf8"),
    fs.readFileSync(path.join(f.root, "secrets.json"), "utf8"),
  ].join("\n");
};

test("名字：大写字母、数字、下划线；保留名和 DESKMATE_ 开头的不许占", () => {
  for (const ok of ["STRIPE_TEST_KEY", "_X", "A1"])
    assert.ok(varNameOk(ok), ok);
  for (const bad of [
    "lower",
    "1ABC",
    "A-B",
    "",
    "PATH",
    "HOME",
    "CODEX_CONFIG",
    "DESKMATE_TOKEN",
    "A".repeat(65),
    42,
  ])
    assert.equal(varNameOk(bad), false, String(bad));
});

test("填了值：列表只说填过没有，列表、推送、两份存盘里都找不到原文", async () => {
  const f = fixture();
  const p = await f.service.add();
  assert.ok(p);
  const got = await f.service.setVar(
    p.id,
    "STRIPE_TEST_KEY",
    "支付测试",
    SECRET,
  );
  assert.deepEqual(got.vars, [
    { name: "STRIPE_TEST_KEY", purpose: "支付测试", set: true },
  ]);
  const all = everything(f);
  assert.ok(all.includes("STRIPE_TEST_KEY"), "名字是公开的");
  assert.equal(all.includes(SECRET), false, "值不能出现在任何地方");
  assert.ok(all.includes("rev:"), "值经钥匙串加密后存着");
});

test("只改用途不动值；值给空串就清掉值、留着名字；删掉连值一起删", async () => {
  const f = fixture();
  const p = await f.service.add();
  assert.ok(p);
  await f.service.setVar(p.id, "API_TOKEN", "旧用途", SECRET);
  await f.service.setVar(p.id, "API_TOKEN", "新用途");
  assert.deepEqual(await f.service.envOf(p.id), {
    env: { API_TOKEN: SECRET },
    missing: [],
  });
  assert.equal(f.service.varsOf(p.id)[0]?.purpose, "新用途");
  await f.service.setVar(p.id, "API_TOKEN", "新用途", "");
  assert.equal(f.service.varsOf(p.id)[0]?.set, false);
  assert.deepEqual(await f.service.envOf(p.id), { env: {}, missing: [] });
  await f.service.setVar(p.id, "API_TOKEN", "新用途", SECRET);
  f.service.deleteVar(p.id, "API_TOKEN");
  assert.deepEqual(f.service.varsOf(p.id), []);
  assert.equal(f.values.has(p.id, "API_TOKEN"), false);
});

test("名字不对、条数超了报参数不对；删项目连值一起删", async () => {
  const f = fixture();
  const p = await f.service.add();
  assert.ok(p);
  await assert.rejects(f.service.setVar(p.id, "PATH", "", "x"));
  await assert.rejects(f.service.setVar(p.id, "bad name", "", "x"));
  for (let i = 0; i < 100; i++) await f.service.setVar(p.id, `V${i}`, "");
  await assert.rejects(f.service.setVar(p.id, "ONE_MORE", ""));
  await f.service.setVar(p.id, "V0", "", SECRET);
  f.service.delete(p.id);
  assert.equal(f.values.has(p.id, "V0"), false);
});

test("解不开的（换了电脑）不放进环境，名字报出来", async () => {
  const f = fixture();
  const p = await f.service.add();
  assert.ok(p);
  await f.service.setVar(p.id, "GOOD", "", SECRET);
  await f.service.setVar(p.id, "BROKEN", "", SECRET);
  // 存盘里那一份换成解不开的
  const file = path.join(f.root, "secrets.json");
  f.service.flush();
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  raw.sealed[p.id].BROKEN = "bad:xxx";
  fs.writeFileSync(file, JSON.stringify(raw));
  const again = new VarValues(new JsonFile(f.root, "secrets.json"), vault);
  assert.deepEqual(await again.open(p.id, f.service.varsOf(p.id)), {
    env: { GOOD: SECRET },
    missing: ["BROKEN"],
  });
});

test("给 AI 的说明：只列填过值的名字和用途，没有值；一条都没有就不带", () => {
  const text = varsPrompt([
    { name: "STRIPE_TEST_KEY", purpose: "支付测试", set: true },
    { name: "NOT_FILLED", purpose: "还没填", set: false },
  ]);
  assert.ok(text.includes("`STRIPE_TEST_KEY` — 支付测试"));
  assert.equal(text.includes("NOT_FILLED"), false);
  assert.match(text, /Never print/);
  assert.equal(varsPrompt([{ name: "X", purpose: "", set: false }]), "");
  assert.equal(varsPrompt([]), "");
});

test("起 agent 进程：值进了进程环境，没进系统提示词也没进消息", async () => {
  const ctx = setup(
    undefined,
    { resume: true, systemPrompt: true },
    60_000,
    undefined,
    () => ({ systemPrompt: "rules" }),
    async () => ({ STRIPE_TEST_KEY: SECRET }),
  );
  const project = await ctx.projects.add();
  assert.ok(project);
  const meta = await ctx.sessions.create(project.id, "codex");
  await until(() =>
    ctx.sessions.list()[0]?.status === "ready" ? true : undefined,
  );
  ctx.sessions.send(meta.id, "hello");
  await until(() => (ctx.agents.seen.prompts.length === 1 ? true : undefined));
  assert.equal(ctx.agents.seen.env[0]?.STRIPE_TEST_KEY, SECRET);
  const said = JSON.stringify([
    ctx.agents.seen.setups,
    ctx.agents.seen.prompts,
  ]);
  assert.equal(said.includes(SECRET), false);
  ctx.sessions.shutdown();
});

test("没有钥匙串（明文存）：项目带上 plainSecrets 让界面写明，存盘的项目登记里不带；有钥匙串就不带", async () => {
  const plain = fixture({ ...vault, plain: true });
  const p = await plain.service.add();
  assert.ok(p);
  assert.equal(plain.service.list()[0]?.plainSecrets, true);
  plain.service.flush();
  assert.ok(
    !fs
      .readFileSync(path.join(plain.root, "projects.json"), "utf8")
      .includes("plainSecrets"),
  );
  const safe = fixture();
  await safe.service.add();
  assert.equal(safe.service.list()[0]?.plainSecrets, undefined);
});

test("删一个项目回的清单和 list() 一个样：别的项目的变量还标着填没填", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vars-"));
  const service = new ProjectService(
    new JsonFile(root, "projects.json"),
    new EventHub(),
    {
      // 每次选一个新文件夹：两个不同的项目
      pickFolder: async () =>
        fs.mkdtempSync(path.join(os.tmpdir(), "vars-proj-")),
      reveal: () => {},
      onRemoved: () => {},
      values: new VarValues(new JsonFile(root, "secrets.json"), vault),
    },
  );
  const a = await service.add();
  const b = await service.add();
  assert.ok(a && b && a.id !== b.id);
  await service.setVar(a.id, "API_TOKEN", "用途", SECRET);
  const left = service.delete(b.id);
  assert.deepEqual(left, service.list());
  assert.equal(left.find((p) => p.id === a.id)?.vars?.[0]?.set, true);
});
