import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

/**
 * 无头自查用的假发布页（serve.ts --test --seed=update / update-full）：让「关于与更新」显示出有新版、
 * 这次是小更新还是完整更新、要下多大（adr-006 补记 2026-12-14）。
 * 只给版本列表和 manifest；两个安装包的地址都回 404，在页面上点了更新也只会停在「下载失败」，
 * 不会真去替换什么、也不会退出。
 */
export const FAKE_UPDATE_VERSION = "99.0.0";
export const FAKE_PATCH_SIZE = 3_663_523;
export const FAKE_FULL_SIZE = 124_940_235;
const SHELL = "a".repeat(64);
const OTHER_SHELL = "b".repeat(64);
const REPO = "deskmate-test/deskmate";

export interface FakeUpdate {
  build: { repo: string; apiBase: string; packaged: boolean; shell: string };
  /** 假的 .app 目录：有了它更新器才算「能一键更新」 */
  bundle: string;
  close(): void;
}

export async function fakeUpdateRelease(
  scratch: string,
  kind: "patch" | "full",
  arch: string = process.arch,
): Promise<FakeUpdate> {
  const v = FAKE_UPDATE_VERSION;
  const names = {
    manifest: `Deskmate-${v}-manifest.json`,
    app: `Deskmate-${v}-app.tar.gz`,
    full: `Deskmate-${v}-darwin-${arch}.zip`,
  };
  const manifest = JSON.stringify({
    version: v,
    shell: kind === "patch" ? SHELL : OTHER_SHELL,
    electron: "0.0.0",
    arch,
    app: { name: names.app, size: FAKE_PATCH_SIZE, sha256: "0".repeat(64) },
    full: { name: names.full, size: FAKE_FULL_SIZE, sha256: "0".repeat(64) },
  });
  let base = "";
  const server = http.createServer((req, res) => {
    if (req.url?.startsWith(`/repos/${REPO}/releases`)) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify([
          {
            tag_name: `v${v}`,
            body: "- Example: drag home widgets onto the island\n- Example: toasts no longer cover the composer",
            published_at: new Date().toISOString(),
            html_url: "",
            assets: [
              {
                name: names.manifest,
                size: manifest.length,
                browser_download_url: `${base}/manifest`,
              },
              {
                name: names.app,
                size: FAKE_PATCH_SIZE,
                browser_download_url: `${base}/app`,
              },
              {
                name: names.full,
                size: FAKE_FULL_SIZE,
                browser_download_url: `${base}/full`,
              },
            ],
          },
        ]),
      );
      return;
    }
    if (req.url === "/manifest") {
      res.writeHead(200, { "content-type": "application/json" }).end(manifest);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  server.unref();
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bundle = path.join(scratch, "Deskmate.app");
  fs.mkdirSync(path.join(bundle, "Contents/Resources/app"), {
    recursive: true,
  });
  return {
    build: { repo: REPO, apiBase: base, packaged: true, shell: SHELL },
    bundle,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}
