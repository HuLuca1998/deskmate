import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import { Updater, type UpdaterDeps } from "./updater.ts";

const shell = "a".repeat(64);
const electron = "45.5.0";
function fixture(t: TestContext, options: Partial<UpdaterDeps> = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "upd-preview-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const apiBase = "https://example.com";
  const release = {
    version: "0.2.0",
    legacy: false,
    missing: false,
    size: 999,
  };
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    const { version, legacy, missing, size } = release;
    const asset = (name: string, route: string) => ({
      name,
      size,
      browser_download_url: apiBase + route,
    });
    const app = asset(`Deskmate-${version}-app.tar.gz`, "/app");
    const full = asset(`Deskmate-${version}-darwin-arm64.zip`, "/full");
    if (url.startsWith(`${apiBase}/repos/`)) {
      const assets = [full];
      if (!legacy)
        assets.push(
          app,
          asset(`Deskmate-${version}-manifest.json`, "/manifest"),
        );
      return Response.json([{ tag_name: `v${version}`, assets }]);
    }
    const route = new URL(url).pathname;
    requests.push(route);
    if (route === "/manifest" && !missing)
      return Response.json({
        version,
        electron,
        arch: "arm64",
        shell,
        app: { name: app.name, size: 123, sha256: shell },
        full: { name: full.name, size: 456, sha256: shell },
      });
    return new Response(null, { status: 404 });
  });
  const updater = new Updater({
    currentVersion: "0.1.0",
    build: { repo: "o/r", apiBase, packaged: true, shell },
    arch: "arm64",
    electronVersion: "1.0.0",
    bundle: path.join(root, "Deskmate.app"),
    cacheDir: path.join(root, "cache"),
    onChange: () => {},
    quit: () => {},
    relaunch: () => {},
    ...options,
  });
  return { updater, requests, release };
}

test("同指纹预告小包，apply 复用清单，换版本重新读取", async (t) => {
  const { updater, requests, release } = fixture(t);
  assert.deepEqual((await updater.check()).info.next, {
    plan: "patch",
    size: 123,
  });
  assert.deepEqual(requests, ["/manifest"]);
  updater.apply();
  // 假下载一律返回 404，等小包和回退整包的请求都结束。
  for (let i = 0; i < 100 && updater.state().progress.phase !== "failed"; i++)
    await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(requests, ["/manifest", "/app", "/full"]);
  release.version = "0.3.0";
  assert.deepEqual((await updater.check()).info.next, {
    plan: "patch",
    size: 123,
  });
  assert.deepEqual(requests, ["/manifest", "/app", "/full", "/manifest"]);
});

test("同 Electron 不同指纹预告整包，取清单的大小", async (t) => {
  const { updater } = fixture(t, {
    electronVersion: electron,
    build: {
      repo: "o/r",
      apiBase: "https://example.com",
      packaged: true,
      shell: "b".repeat(64),
    },
  });
  assert.deepEqual((await updater.check()).info.next, {
    plan: "full",
    size: 456,
  });
});

test("旧发布预告整包，资产大小为零时清空预告", async (t) => {
  const { updater, release } = fixture(t);
  release.legacy = true;
  assert.deepEqual((await updater.check()).info.next, {
    plan: "full",
    size: 999,
  });
  release.size = 0;
  assert.equal((await updater.check()).info.next, null);
});

test("清单 404 不报检查错误，预告用整包资产大小", async (t) => {
  const { updater, release, requests } = fixture(t);
  release.missing = true;
  const { info } = await updater.check();
  assert.deepEqual(requests, ["/manifest"]);
  assert.equal(info.checkError, null);
  assert.deepEqual(info.next, { plan: "full", size: 999 });
});

test("没有新版、没有 bundle 或缓存目录时不读清单", async (t) => {
  for (const options of [
    { currentVersion: "0.2.0" },
    { bundle: null },
    { cacheDir: undefined },
  ]) {
    const { updater, requests } = fixture(t, options);
    const { info } = await updater.check();
    assert.equal(info.checkError, null);
    assert.equal(info.next, null);
    assert.deepEqual(requests, []);
    t.mock.restoreAll();
  }
});
