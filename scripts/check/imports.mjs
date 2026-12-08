#!/usr/bin/env node
/**
 * 引用边界（adr-007，docs/rules/03-layout.md）：
 *   1. client 只能引用 server/src/contract/，不引 server 的别处
 *   2. client 的界面代码不引 electron、不引 node:*（测试文件可以引 node:test 一类）
 *   3. server/src/contract/ 只放纯函数：不引 electron、不引 node:*，不引 contract 以外的文件
 *   4. server 不引 client
 *   5. 发给插件的 sdk（server/src/plugins/sdk-*.ts）跑在插件的沙箱页面里：只许互相引用，
 *      引了别的，编出来的 sdk.js 会去取一个协议不发的文件，所有插件都连不上
 */
import path from "node:path";
import { read, repoFiles, report } from "./repo.mjs";

const SPEC = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
const SDK = /^server\/src\/plugins\/sdk-[a-z-]+\.ts$/;
const errors = [];
const files = repoFiles().filter((f) => /^(client|server)\/src\/.*\.(ts|tsx|cts|mts)$/.test(f));

for (const file of files) {
  const test = /\.test\.ts$/.test(file);
  const inContract = file.startsWith("server/src/contract/");
  for (const [, spec] of read(file).matchAll(SPEC)) {
    const bad = (why) => errors.push(`${file}: 引用了 ${spec}——${why}`);
    if (spec === "electron" || spec.startsWith("node:")) {
      if (inContract && !test) bad("contract 只放纯函数，两边都要能用");
      if (file.startsWith("client/") && !test) bad("界面跑在页面里，碰不到 Electron 和 Node");
      continue;
    }
    if (!spec.startsWith(".")) continue;
    const target = path.normalize(path.join(path.dirname(file), spec));
    if (file.startsWith("client/") && target.startsWith("server/") && !target.startsWith("server/src/contract/")) {
      bad("client 只能引用 server/src/contract/");
    }
    if (file.startsWith("server/") && target.startsWith("client/")) bad("server 不引 client");
    if (SDK.test(file) && !SDK.test(target)) bad("sdk 只许引用同目录的 sdk-*.ts（名单在 plugins/files.ts 的 SDK_MODULES）");
    if (inContract && !target.startsWith("server/src/contract/")) bad("contract 只引 contract 自己");
  }
}
report("引用边界检查", errors, `引用边界检查通过（${files.length} 个文件）`);
