#!/usr/bin/env node
/**
 * 多语言（docs/rules/14-i18n.md）：
 *   1. 每个模块中英两份都在，键一一对上（多一个少一个都不行）
 *   2. client 的代码里（注释、测试文件除外）不写死中文：文案一律写键
 *   3. 代码里写死的键 t("模块:路径") 在词条里真有（拼接出来的动态键不查）
 *   4. server 交给界面的话都有词条：错误码表里的每个键、更新进度 msg("…") 用到的键，在 messages 模块里中英都有
 *   5. server 的代码里也不写死中文；唯一的例外是 server/src/i18n/（主进程自己画的应用菜单）
 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, read, repoFiles, report } from "./repo.mjs";

const LOCALES_DIR = "client/src/i18n/locales";
const LANGS = ["zh-CN", "en-US"];
const errors = [];

/** 把嵌套的词条摊平成 a.b.c 的键 */
function flatten(obj, prefix = "") {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === "object" && v !== null ? flatten(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

const keys = {};
for (const lang of LANGS) {
  keys[lang] = new Map();
  const dir = path.join(ROOT, LOCALES_DIR, lang);
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const ns = file.replace(/\.json$/, "");
    keys[lang].set(ns, new Set(flatten(JSON.parse(read(`${LOCALES_DIR}/${lang}/${file}`)))));
  }
}
const [base, ...others] = LANGS;
for (const other of others) {
  for (const ns of new Set([...keys[base].keys(), ...keys[other].keys()])) {
    const a = keys[base].get(ns);
    const b = keys[other].get(ns);
    if (!a || !b) {
      errors.push(`${ns}.json：${a ? other : base} 缺这个模块`);
      continue;
    }
    for (const k of a) if (!b.has(k)) errors.push(`${other}/${ns}.json 缺键 ${k}`);
    for (const k of b) if (!a.has(k)) errors.push(`${base}/${ns}.json 缺键 ${k}`);
  }
}

const CJK = /[㐀-鿿＀-￯　-〿]/;
const code = repoFiles().filter(
  (f) =>
    /^(client|server)\/src\/.*\.(ts|tsx|cts)$/.test(f) &&
    !/\.test\.ts$/.test(f) &&
    !f.startsWith("client/src/components/ui/") &&
    !f.startsWith("server/src/i18n/"),
);
for (const file of code) {
  // 去掉注释（块注释、JSX 里的 {/* */}、行注释）再找中文
  const text = read(file)
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  text.split("\n").forEach((line, i) => {
    if (CJK.test(line)) errors.push(`${file}:${i + 1}: 写死了中文，改成词条的键（${line.trim().slice(0, 40)}）`);
  });
  for (const [, ns, key] of text.matchAll(/\bt\(\s*["']([\w-]+):([\w.-]+)["']/g)) {
    if (!keys[base].get(ns)?.has(key)) errors.push(`${file}: 用了不存在的词条 ${ns}:${key}`);
  }
}
// 4：server 交给界面的键（错误码、更新进度）都要有词条
const messages = keys[base].get("messages") ?? new Set();
const serverKeys = new Set();
for (const [, key] of read("server/src/contract/api/errors.ts").matchAll(/"(err\.[\w.]+)"/g)) serverKeys.add(key);
for (const f of repoFiles().filter((x) => /^server\/src\/.*\.ts$/.test(x) && !x.endsWith(".test.ts"))) {
  for (const [, key] of read(f).matchAll(/\bmsg\(\s*"([\w.]+)"/g)) serverKeys.add(key);
}
for (const key of serverKeys) {
  for (const lang of LANGS) {
    if (!keys[lang].get("messages")?.has(key)) errors.push(`${lang}/messages.json 缺 server 交来的键 ${key}`);
  }
}
if (messages.size === 0) errors.push("messages 模块是空的：错误码和更新进度的词条放在这里");

report("多语言检查", errors, `多语言检查通过（${LANGS.length} 种语言、${keys[base].size} 个模块、${code.length} 个代码文件）`);
