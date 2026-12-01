#!/usr/bin/env node
/**
 * 文档检查：规范里写成「机器会拦」的那几条（docs/rules/10-docs.md §6）。
 *
 *   1. 根 AGENTS.md ≤ 120 行、≤ 10 KB；目录级 AGENTS.md ≤ 120 行
 *   2. 目录级 CLAUDE.md 只有一行 @AGENTS.md；根 CLAUDE.md 第一行是 @AGENTS.md；两者成对出现
 *   3. Markdown 里的相对链接指向的文件都在，且不出仓库（仓库外的资料写成纯文字出处）
 *   4. docs/rules/INDEX.md 列出了 docs/rules/ 下的每一篇
 *   5. .claude/rules/*.md 都有 paths 头
 *
 * 不依赖任何包。从仓库根目录算路径，在哪个目录下跑都一样。出错时逐条列出并以 1 退出。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const errors = [];
const fail = (file, message) => errors.push(`${file}: ${message}`);

/** 仓库里的文件（已跟踪的加上还没提交、没被忽略的） */
const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard"],
  { cwd: ROOT, encoding: "utf8" },
)
  .split("\n")
  .filter((f) => f && fs.existsSync(path.join(ROOT, f)));
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const lines = (text) => text.replace(/\n$/, "").split("\n").length;

// 1、2：AGENTS.md 与 CLAUDE.md
const agents = files.filter((f) => path.basename(f) === "AGENTS.md");
const claudes = files.filter((f) => path.basename(f) === "CLAUDE.md");
for (const f of agents) {
  const text = read(f);
  if (lines(text) > 120) fail(f, `${lines(text)} 行，上限 120`);
  if (f === "AGENTS.md" && Buffer.byteLength(text) > 10 * 1024) {
    fail(f, `${Buffer.byteLength(text)} 字节，上限 10 KB`);
  }
  const pair = path.join(path.dirname(f), "CLAUDE.md");
  if (!claudes.includes(pair)) fail(f, "旁边缺一份 CLAUDE.md");
}
for (const f of claudes) {
  const text = read(f);
  if (f === "CLAUDE.md") {
    if (text.split("\n")[0]?.trim() !== "@AGENTS.md") {
      fail(f, "第一行必须是 @AGENTS.md");
    }
  } else if (text.trim() !== "@AGENTS.md") {
    fail(f, "目录级 CLAUDE.md 只能有一行 @AGENTS.md，规则写进 AGENTS.md");
  }
  const pair = path.join(path.dirname(f), "AGENTS.md");
  if (!agents.includes(pair)) fail(f, "旁边缺一份 AGENTS.md");
}

// 3：相对链接
const LINK = /\[[^\]]*\]\(([^)\s]+)\)/g;
for (const f of files.filter((name) => name.endsWith(".md"))) {
  const text = read(f).replace(/```[\s\S]*?```/g, "");
  for (const [, raw] of text.matchAll(LINK)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.startsWith("#")) continue;
    const target = decodeURIComponent(raw.split("#")[0] ?? "");
    if (!target) continue;
    const resolved = path.normalize(path.join(path.dirname(f), target));
    // 指向仓库外的链接换一台机器、换一个检出位置就断了
    if (resolved.startsWith("..")) {
      fail(f, `链接 ${raw} 指向仓库外，改成纯文字出处`);
      continue;
    }
    if (!fs.existsSync(path.join(ROOT, resolved))) {
      fail(f, `链接指向的 ${raw} 不存在`);
    }
  }
}

// 4：规范索引不漏列
const RULES = "docs/rules";
const index = files.includes(`${RULES}/INDEX.md`)
  ? read(`${RULES}/INDEX.md`)
  : "";
for (const f of files.filter((name) => path.dirname(name) === RULES)) {
  const name = path.basename(f);
  if (name !== "INDEX.md" && !index.includes(`(${name})`)) {
    fail(`${RULES}/INDEX.md`, `没有列出 ${name}`);
  }
}

// 5：按文件类型载入的规则要有 paths 头
for (const f of files.filter((name) =>
  /^\.claude\/rules\/.+\.md$/.test(name),
)) {
  if (!/^---\n(?:[\s\S]*?\n)?paths:\n[\s\S]*?\n---\n/.test(read(f))) {
    fail(f, "开头缺 paths 头，Claude 不知道什么时候载入它");
  }
}

if (errors.length > 0) {
  console.error(`文档检查没通过（${errors.length} 处）：`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
console.log(
  `文档检查通过：${agents.length} 份 AGENTS.md，链接、索引、规则头都对得上`,
);
