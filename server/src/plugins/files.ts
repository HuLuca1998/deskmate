import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import type { PluginManifest } from "../contract/plugins/manifest.ts";

const FILE_MAX = 4 * 1024 * 1024;
const CACHE_MAX = 32 * 1024 * 1024;
const files = new Map<
  string,
  { bytes: Uint8Array<ArrayBuffer>; type: string }
>();
const generations = new Map<string, number>();
let cachedBytes = 0;

/** 停用、卸载、更新后释放该插件的文件缓存，阻止旧读请求重新填充。 */
export function forgetPluginFiles(id: string): void {
  generations.set(id, (generations.get(id) ?? 0) + 1);
  for (const [key, value] of files) {
    if (key.startsWith(`${id}@`)) {
      files.delete(key);
      cachedBytes -= value.bytes.byteLength;
    }
  }
}

/**
 * 插件来源下的文件（docs/adr-009-外来插件与热安装.md §3、§5 和补记）：
 * 插件仓库里的页面和脚本，加上我们自己的两个虚拟文件——宿主页面和 sdk。
 * 每个回复都带 CSP：只许连自己和清单里声明过的地址，跨插件的请求在页面那边就被拦下。
 */

/** 页面 sdk 的地址：页面一律 `import { connect } from "/__deskmate/sdk.js"` */
export const SDK_PATH = "/__deskmate/sdk.js";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
};

/** 一个插件的 CSP。清单里的地址已经查过只有 http/https/ws/wss 的主机（contract/plugins/manifest.ts） */
function respond(
  body: string | Uint8Array<ArrayBuffer>,
  type: string,
  status = 200,
): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": type,
      // 页面在 sandbox 的 iframe 里（不透明来源）：模块脚本要 CORS 才加载得了（adr-030 补记）
      "access-control-allow-origin": "*",
      // 更新插件后一定拿到新文件：不让浏览器缓存
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/**
 * 页面 sdk（插件 2.0）：page-sdk.ts 编好的文件和本文件在同一个目录（build/server/plugins/）。
 * 直接跑 .ts（开发、测试、serve.ts --test）时没有编好的文件：当场去掉类型发出去。
 */
let sdkText: Promise<string> | undefined;
export function readSdk(): Promise<string> {
  sdkText ??= (async () => {
    try {
      return await fs.promises.readFile(
        path.join(import.meta.dirname, "page-sdk.js"),
        "utf8",
      );
    } catch {
      const source = await fs.promises.readFile(
        path.join(import.meta.dirname, "page-sdk.ts"),
        "utf8",
      );
      return stripTypeScriptTypes(source);
    }
  })();
  return sdkText;
}

/**
 * 发一个文件。一律相对仓库根：后台代码编出来的几个模块互相 import 时用相对路径就能找到；
 * 页面的地址由界面拼成「ui 目录/页面」（pageUrl）。插件本来就能读自己仓库里的东西，这样不放宽什么；
 * 跳出插件目录的（.. 或指到外面的符号链接）一律 404。
 */
export async function servePluginFile(
  url: URL,
  m: PluginManifest,
  dir: string,
  commit = "",
  read: (file: string) => Promise<Uint8Array<ArrayBuffer>> = async (file) =>
    new Uint8Array(await fs.promises.readFile(file)),
): Promise<Response> {
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    // 坏的 % 编码：当找不到
    return respond("not found", "text/plain", 404);
  }
  const relative = pathname.replace(/^\/+/, "");
  const type = TYPES[path.extname(relative).toLowerCase()];
  if (!type) return respond("not found", "text/plain", 404);
  const key = `${m.id}@${commit}:${relative}`;
  const hit = files.get(key);
  if (hit) {
    files.delete(key);
    files.set(key, hit);
    return respond(hit.bytes, hit.type);
  }
  const generation = generations.get(m.id) ?? 0;
  try {
    const target = path.resolve(dir, `./${relative}`);
    if (!target.startsWith(dir + path.sep))
      return respond("not found", "text/plain", 404);
    const [file, root] = await Promise.all([
      fs.promises.realpath(target),
      fs.promises.realpath(dir),
    ]);
    if (
      !file.startsWith(root + path.sep) ||
      !(await fs.promises.stat(file)).isFile()
    )
      return respond("not found", "text/plain", 404);
    const bytes = await read(file);
    if (
      bytes.byteLength <= FILE_MAX &&
      generation === (generations.get(m.id) ?? 0)
    ) {
      const previous = files.get(key);
      if (previous) cachedBytes -= previous.bytes.byteLength;
      files.delete(key);
      files.set(key, { bytes, type });
      cachedBytes += bytes.byteLength;
      while (cachedBytes > CACHE_MAX) {
        const oldest = files.entries().next().value;
        if (!oldest) break;
        files.delete(oldest[0]);
        cachedBytes -= oldest[1].bytes.byteLength;
      }
    }
    return respond(bytes, type);
  } catch {
    return respond("not found", "text/plain", 404);
  }
}

/** 发页面 sdk */
export async function serveSdk(): Promise<Response> {
  return respond(await readSdk(), TYPES[".js"] ?? "");
}
