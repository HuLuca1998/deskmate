#!/usr/bin/env node
/**
 * 仓库级检查的唯一入口（make check）。**检查项的清单只写在这里**，别处只说「见 scripts/check.mjs」。
 * 每一项是 scripts/check/ 下的一个脚本，或一条命令；全部跑完再报，有一项没过就以 1 退出。
 */
import { spawnSync } from "node:child_process";
import { ROOT } from "./check/repo.mjs";

const ALL = [
  ["目录摆放", ["node", "scripts/check/layout.mjs"]],
  ["文档", ["node", "scripts/check/docs.mjs"]],
  ["单文件行数", ["node", "scripts/check/size.mjs"]],
  ["引用边界", ["node", "scripts/check/imports.mjs"]],
  ["多语言", ["node", "scripts/check/i18n.mjs"]],
  ["Shell 脚本", ["node", "scripts/check/shell.mjs"]],
  ["覆盖窗口", ["node", "scripts/check/overlay.mjs"]],
  ["守护钩子", ["python3", "-I", ".claude/hooks/test_guard.py"]],
];

const failed = [];
for (const [name, [cmd, ...args]] of ALL) {
  const r = spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
  if (r.status !== 0) failed.push(name);
}
if (failed.length > 0) {
  console.error(`\nmake check 没通过：${failed.join("、")}`);
  process.exit(1);
}
console.log(`\nmake check 全部通过（${ALL.length} 项）`);
