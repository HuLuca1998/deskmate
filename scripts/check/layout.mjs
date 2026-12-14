#!/usr/bin/env node
/**
 * 目录摆放（adr-007，docs/rules/03-code.md §1）：
 *   1. 仓库根进 git 的只有这几样：server client docs scripts、三份说明、Makefile、.gitignore、AI 工具目录和外来 skill 的锁文件
 *   2. 编译产物只进 build/（不进 git）：仓库里不该有 dist/ out/ 这类目录
 *   3. client 的样式文件只允许三份：src/index.css（主题变量与基础层）、src/motion.css（全局动效与公共控件原语）
 *      和 dockview 的皮肤；业务组件的样式写在 className 上（Tailwind），不另写 CSS 文件——全局类名会串门
 *      （2026-12-01 设置里的分类跟着菜单变过）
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
  // npx skills 记外来 skill 的来源和哈希，`npx skills update -p` 从仓库根读它（.agents/skills/INDEX.md）
  "skills-lock.json",
]);

const CLIENT_CSS = new Set([
  "client/src/index.css",
  "client/src/motion.css",
  "client/src/components/shell/dockview.css",
]);

const errors = [];
const files = repoFiles();
for (const f of files) {
  const top = f.split("/")[0] ?? f;
  if (!ROOT_ALLOWED.has(top)) {
    errors.push(`${f}: 仓库根不放「${top}」，只放 ${[...ROOT_ALLOWED].join(" ")}（本机的东西放 build/ 或 tmp/）`);
  }
  if (/(^|\/)(dist|out)\//.test(f)) errors.push(`${f}: 编译产物只进仓库根的 build/`);
  if (f.startsWith("client/") && f.endsWith(".css") && !CLIENT_CSS.has(f)) {
    errors.push(`${f}: client 不另写样式文件，样式写在组件的 className 上（docs/rules/03-code.md §1）`);
  }
}
report("目录摆放检查", [...new Set(errors)], `目录摆放检查通过（${files.length} 个文件）`);
