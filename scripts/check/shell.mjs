#!/usr/bin/env node
/**
 * Shell 脚本的坑：变量后面紧跟中文（`$VERSION）`），bash 在 UTF-8 下会把中文字节当成变量名的一部分，
 * 读出来是没定义的变量，`set -u` 下脚本直接退出（2026-12-01 第一次发布时实测踩到）。
 * 变量后面要接非 ASCII 的字，一律写成 `${VERSION}`。查进了 git 的 .sh 和 scripts/ 下没后缀的脚本。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ROOT } from "./repo.mjs";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
  cwd: ROOT,
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => f && !f.startsWith("tmp/") && (f.endsWith(".sh") || /^scripts\/[^/.]+$/.test(f)))
  .filter((f) => fs.existsSync(path.join(ROOT, f)));

const BAD = /\$[A-Za-z_][A-Za-z0-9_]*(?=[^\x00-\x7F])/u;
const problems = [];
for (const file of files) {
  fs.readFileSync(path.join(ROOT, file), "utf8")
    .split("\n")
    .forEach((line, i) => {
      if (!line.trimStart().startsWith("#") && BAD.test(line)) problems.push(`  ${file}:${i + 1}: ${line.trim()}`);
    });
}
if (files.length === 0) {
  console.error("Shell 脚本检查没读到任何脚本，检查本身可能坏了");
  process.exit(1);
}
if (problems.length > 0) {
  console.error(`Shell 脚本检查没通过（${problems.length} 处）：变量后紧跟中文，改成 \${变量}`);
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Shell 脚本检查通过（${files.length} 个脚本）`);
