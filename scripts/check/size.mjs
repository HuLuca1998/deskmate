#!/usr/bin/env node
/**
 * 正式代码单文件 ≤ 500 行代码（docs/rules/03-code.md §2）：空行和注释不计。
 * 查仓库里进了 git 的源码和样式（tmp/ 不进 git，自然不查）。超了逐个列出并以 1 退出；
 * 301–500 行的只提醒，不算失败。不依赖任何包。
 */
import { read, repoFiles } from "./repo.mjs";

const LIMIT = 500;
const WATCH = 300;
const SOURCE = /\.(ts|tsx|cts|mts|js|mjs|cjs|css)$/;

const files = repoFiles().filter(
  (f) => SOURCE.test(f) && !f.startsWith("tmp/"),
);

/** 去掉注释后剩下的非空行数。字符串里恰好有注释符号的情况不管，误差只会让数变小一点 */
function codeLines(text, css = false) {
  let body = text.replace(/\/\*[\s\S]*?\*\//g, "");
  if (!css) body = body.replace(/^\s*\/\/.*$/gm, "");
  return body.split("\n").filter((line) => line.trim() !== "").length;
}

const over = [];
const watch = [];
for (const file of files) {
  const count = codeLines(read(file), file.endsWith(".css"));
  if (count > LIMIT)
    over.push(`${file}: ${count} 行代码，上限 ${LIMIT}，当次拆`);
  else if (count > WATCH)
    watch.push(`${file}: ${count} 行代码（下次改到它时顺手拆）`);
}

for (const line of watch) console.log(`关注 ${line}`);
if (over.length > 0) {
  console.error(`单文件超过 ${LIMIT} 行代码：`);
  for (const line of over) console.error(`  ${line}`);
  process.exit(1);
}
console.log(`单文件行数检查通过（${files.length} 个文件）`);
