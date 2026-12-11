import fs from "node:fs";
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

export const VIRTUAL_PREFIX = "/__deskmate/";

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
export function cspFor(m: PluginManifest): string {
  const hosts = m.permissions.hosts.join(" ");
  const httpHosts = m.permissions.hosts
    .filter((h) => h.startsWith("http"))
    .join(" ");
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${httpHosts}`.trim(),
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ${hosts}`.trim(),
    "worker-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    // 只许被客户端（file://）和自己嵌
    "frame-ancestors file: 'self'",
  ].join("; ");
}

function respond(
  body: string | Uint8Array<ArrayBuffer>,
  type: string,
  m: PluginManifest,
  status = 200,
): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": type,
      "content-security-policy": cspFor(m),
      // 更新插件后一定拿到新文件：不让浏览器缓存
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}

/** 宿主页面：起 sdk，拿 ctx，加载插件的后台代码，调它的 activate */
export function hostPage(m: PluginManifest): { html: string; js: string } {
  const main = `/${m.main ?? ""}`;
  return {
    html: `<!doctype html><meta charset="utf-8"><title>${m.id}</title><script type="module" src="${VIRTUAL_PREFIX}host.js"></script>\n`,
    js: [
      `import { connect } from "${VIRTUAL_PREFIX}sdk.js";`,
      "try {",
      '  const ctx = await connect({ role: "main" });',
      `  const mod = await import(${JSON.stringify(main)});`,
      '  if (typeof mod.activate !== "function") throw new Error("plugin main has no activate(ctx)");',
      "  await mod.activate(ctx);",
      "  let lastReport = -Infinity;",
      "  const report = (err) => {",
      "    if (Date.now() - lastReport < 5000) return;",
      "    lastReport = Date.now();",
      "    const message = String(err instanceof Error ? err.message : err).slice(0, 300);",
      '    void fetch("/__api/v1/reportError", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message, phase: "runtime" }) }).catch(() => {});',
      "  };",
      '  addEventListener("error", e => report(e.error ?? e.message));',
      '  addEventListener("unhandledrejection", e => report(e.reason));',
      "} catch (err) {",
      "  const message = String(err instanceof Error ? err.message : err).slice(0, 300);",
      '  await fetch("/__api/v1/reportError", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) });',
      "}",
      "",
    ].join("\n"),
  };
}

/**
 * sdk 的几个模块：地址里的名字 → 编好的文件（和本文件编在同一个目录，build/server/plugins/）。
 * sdk.js 用相对路径 import 别的几个，所以都发在 /__deskmate/ 下面。
 */
export const SDK_MODULES: Readonly<Record<string, string>> = {
  "sdk.js": "sdk-runtime.js",
  "sdk-workspace.js": "sdk-workspace.js",
  "sdk-agent.js": "sdk-agent.js",
};

export async function readSdk(name = "sdk.js"): Promise<string> {
  try {
    return await fs.promises.readFile(
      path.join(import.meta.dirname, SDK_MODULES[name] ?? ""),
      "utf8",
    );
  } catch {
    // 直接跑 .ts 的测试里没有编好的文件：页面拿到一个会报错的模块，测试不会去加载它
    return 'throw new Error("deskmate sdk is not built");\n';
  }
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
  sdk: (name?: string) => string | Promise<string> = readSdk,
  commit = "",
  read: (file: string) => Promise<Uint8Array<ArrayBuffer>> = async (file) =>
    new Uint8Array(await fs.promises.readFile(file)),
): Promise<Response> {
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    // 坏的 % 编码：当找不到
    return respond("not found", "text/plain", m, 404);
  }
  if (
    pathname === `${VIRTUAL_PREFIX}host.html` ||
    pathname === `${VIRTUAL_PREFIX}host.js`
  ) {
    if (!m.main) return respond("no background code", "text/plain", m, 404);
    const page = hostPage(m);
    return pathname.endsWith(".html")
      ? respond(page.html, TYPES[".html"] ?? "", m)
      : respond(page.js, TYPES[".js"] ?? "", m);
  }
  const sdkName = pathname.startsWith(VIRTUAL_PREFIX)
    ? pathname.slice(VIRTUAL_PREFIX.length)
    : "";
  if (Object.hasOwn(SDK_MODULES, sdkName))
    return respond(await sdk(sdkName), TYPES[".js"] ?? "", m);
  const relative = pathname.replace(/^\/+/, "");
  const type = TYPES[path.extname(relative).toLowerCase()];
  if (!type) return respond("not found", "text/plain", m, 404);
  const key = `${m.id}@${commit}:${relative}`;
  const hit = files.get(key);
  if (hit) {
    files.delete(key);
    files.set(key, hit);
    return respond(hit.bytes, hit.type, m);
  }
  const generation = generations.get(m.id) ?? 0;
  try {
    const target = path.resolve(dir, `./${relative}`);
    if (!target.startsWith(dir + path.sep))
      return respond("not found", "text/plain", m, 404);
    const [file, root] = await Promise.all([
      fs.promises.realpath(target),
      fs.promises.realpath(dir),
    ]);
    if (
      !file.startsWith(root + path.sep) ||
      !(await fs.promises.stat(file)).isFile()
    )
      return respond("not found", "text/plain", m, 404);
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
    return respond(bytes, type, m);
  } catch {
    return respond("not found", "text/plain", m, 404);
  }
}
