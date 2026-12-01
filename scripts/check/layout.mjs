#!/usr/bin/env node
/**
 * 目录摆放（adr-007，docs/rules/03-layout.md）：
 *   1. 仓库根进 git 的只有这几样：server client docs scripts、三份说明、Makefile、.gitignore、AI 工具目录
 *   2. 编译产物只进 build/（不进 git）：仓库里不该有 dist/ out/ 这类目录
 *   3. 两个包里没有自己的锁文件以外的 npm 根配置（根上不放 package.json）
 */
import { repoFiles, report } from "./repo.mjs";

const ROOT_ALLOWED = new Set([
  "server",
  "client",
  "docs",
  "scripts",
  "AGENTS.md",
  "CLAUDE.md",
  "README.md",
  "Makefile",
  ".gitignore",
  ".agents",
  ".claude",
  ".codex",
]);

const errors = [];
const files = repoFiles();
for (const f of files) {
  const top = f.split("/")[0] ?? f;
  if (!ROOT_ALLOWED.has(top)) {
    errors.push(`${f}: 仓库根不放「${top}」，只放 ${[...ROOT_ALLOWED].join(" ")}（本机的东西放 build/ 或 tmp/）`);
  }
  if (/(^|\/)(dist|out)\//.test(f)) errors.push(`${f}: 编译产物只进仓库根的 build/`);
}
report("目录摆放检查", [...new Set(errors)], `目录摆放检查通过（${files.length} 个文件）`);
