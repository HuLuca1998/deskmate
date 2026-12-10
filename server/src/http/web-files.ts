import fs from "node:fs";
import type http from "node:http";
import path from "node:path";

/**
 * 把编好的界面（build/client）发给浏览器（docs/adr-024-web版与三种终端.md §4）。
 * 页面本身不是秘密，数据全在接口后面，所以排在令牌校验前面；只发这个目录里的、认得类型的文件。
 * 正式的客户端不开这条路：谁能从浏览器进来还没定（adr-024 §7），现在只有无头自查入口给。
 */

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

/** 请求的路径落在 dir 里的哪个文件；越出目录、类型不认识、不是文件的回 undefined */
export function webFile(dir: string, pathname: string): string | undefined {
  let rel: string;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (rel.includes("\0")) return undefined;
  const root = path.resolve(dir);
  const file = path.resolve(
    root,
    `.${rel.endsWith("/") ? `${rel}index.html` : rel}`,
  );
  if (!Object.hasOwn(TYPES, path.extname(file).toLowerCase())) return undefined;
  try {
    // 一处把关：解开 .. 和符号链接之后的真实位置必须还在目录里
    const real = fs.realpathSync(file);
    const realRoot = fs.realpathSync(root);
    if (!real.startsWith(realRoot + path.sep) || !fs.statSync(real).isFile())
      return undefined;
    return real;
  } catch {
    return undefined;
  }
}

/** 发了回 true；不归这里管的（不是 GET、找不到文件）回 false，由后面的接口照常处理 */
export function serveWeb(
  dir: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
): boolean {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const file = webFile(dir, pathname);
  if (!file) return false;
  res.writeHead(200, {
    "Content-Type": TYPES[path.extname(file).toLowerCase()],
    "Content-Length": fs.statSync(file).size,
    // 界面一更新文件名就变（vite 的摘要），入口页不缓存
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  if (req.method === "HEAD") res.end();
  else fs.createReadStream(file).pipe(res);
  return true;
}
