import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { JsonFile } from "../../store/json-file.ts";
import { PluginSecrets } from "./secrets.ts";

const vault = {
  seal: async (t: string) => `sealed:${Buffer.from(t).toString("base64")}`,
  open: async (s: string) =>
    s.startsWith("sealed:")
      ? Buffer.from(s.slice(7), "base64").toString()
      : undefined,
};

test("密钥：存进去是密文，读回来是原文；删掉回 null；只列键不回值", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dm-secrets-"));
  const s = new PluginSecrets(dir, vault);
  await s.set("infra", "db.pw", "hunter2");
  assert.equal(await s.get("infra", "db.pw"), "hunter2");
  assert.deepEqual(s.keys("infra"), ["db.pw"]);
  JsonFile.flushAll();
  const disk = fs.readFileSync(path.join(dir, "infra", "secrets.json"), "utf8");
  assert.ok(!disk.includes("hunter2"), "盘上不能有明文");
  // 别的插件看不到
  assert.equal(await s.get("other", "db.pw"), null);
  // 重新开一份，从盘上读回来
  assert.equal(
    await new PluginSecrets(dir, vault).get("infra", "db.pw"),
    "hunter2",
  );
  await s.set("infra", "db.pw", null);
  assert.equal(await s.get("infra", "db.pw"), null);
  assert.deepEqual(s.keys("infra"), []);
});

test("密钥：键名、值的长短有限；解不开的当没填", async () => {
  const s = new PluginSecrets(undefined, vault);
  await assert.rejects(s.set("infra", "../x", "v"));
  await assert.rejects(s.set("infra", "k", "x".repeat(9000)));
  await assert.rejects(s.set("infra", "k", 42));
  const broken = new PluginSecrets(undefined, {
    ...vault,
    open: async () => undefined,
  });
  await broken.set("infra", "k", "v");
  assert.equal(await broken.get("infra", "k"), null);
});
