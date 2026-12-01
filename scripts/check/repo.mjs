/**
 * 检查脚本共用的两样：仓库根在哪、仓库里有哪些文件（已跟踪的加上还没提交、没被忽略的）。
 * 不依赖任何包。
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function repoFiles() {
  return execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: ROOT,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => f && fs.existsSync(path.join(ROOT, f)));
}

export const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

/** 打印结果并按有没有错退出 */
export function report(name, errors, okMessage) {
  if (errors.length === 0) {
    console.log(okMessage);
    return;
  }
  console.error(`${name}没通过（${errors.length} 处）：`);
  for (const e of errors) console.error(`  ${e}`);
  process.exit(1);
}
