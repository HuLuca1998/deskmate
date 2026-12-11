#!/usr/bin/env node
/**
 * 引用边界（adr-007，docs/rules/03-layout.md）：
 *   1. client 只能引用 server/src/contract/，不引 server 的别处
 *   2. client 的界面代码不引 electron、不引 node:*（测试文件可以引 node:test 一类）
 *   3. server/src/contract/ 只放纯函数：不引 electron、不引 node:*，不引 contract 以外的文件
 *   4. server 不引 client
 *   6. server 里只有外壳碰 electron（adr-030 §3）：index.ts、windows/、shell/、preload/、selfcheck/；
 *      core 和各模块要在纯 Node 里跑（serve.ts、接口测试、无头自查）
 *   5. 插件 2.0 的两头单独跑（adr-030 §4）：页面 sdk（server/src/plugins/page-sdk.ts）原样发给浏览器，什么都不许引；
 *      插件进程里的 runner.ts 只许引 rpc.ts 和 node:*，引了宿主的别处，插件进程会把半个宿主加载进来
 */
import path from "node:path";
import { read, repoFiles, report } from "./repo.mjs";

const SPEC = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;
const PAGE_SDK = "server/src/plugins/page-sdk.ts";
const RUNNER = "server/src/plugins/runner.ts";
const SHELL = /^server\/src\/(index\.ts|(windows|shell|preload|selfcheck)\/)/;
const errors = [];
const files = repoFiles().filter((f) => /^(client|server)\/src\/.*\.(ts|tsx|cts|mts)$/.test(f));

for (const file of files) {
  const test = /\.test\.ts$/.test(file);
  const inContract = file.startsWith("server/src/contract/");
  for (const [, spec] of read(file).matchAll(SPEC)) {
    const bad = (why) => errors.push(`${file}: 引用了 ${spec}——${why}`);
    if (spec === "electron" && file.startsWith("server/") && !SHELL.test(file))
      bad("只有外壳（index.ts、windows/、shell/、preload/、selfcheck/）碰 electron，core 要在纯 Node 里跑");
    if (file === PAGE_SDK) bad("页面 sdk 原样发给浏览器，什么都不许引");
    if (file === RUNNER && spec === "electron") bad("插件进程是纯 Node");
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
    if (file === RUNNER && target !== "server/src/plugins/rpc.ts") bad("runner 只许引 rpc.ts 和 node:*");
    if (inContract && !target.startsWith("server/src/contract/")) bad("contract 只引 contract 自己");
  }
}
report("引用边界检查", errors, `引用边界检查通过（${files.length} 个文件）`);
