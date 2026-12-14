import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { type TestContext, test } from "node:test";
import type { UpdateState } from "../../contract/update-state.ts";
import { Updater, type UpdaterDeps } from "./updater.ts";

/**
 * 用本地造的发布服务把更新走一遍：查 Releases → 下载 → 解包 → 替换一个假的 .app。
 * 真的 GitHub 和真的 .app 没有跑过（docs/adr-006-版本与更新.md「还没验证的」）。
 * 解包和替换用 ditto，只在 macOS 上跑得了。
 */

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "upd-"));

/** 造一个 .app 的骨架，里面放一个能看出版本的记号 */
function fakeApp(dir: string, version: string): string {
  const bundle = path.join(dir, "Deskmate.app");
  fs.mkdirSync(path.join(bundle, "Contents/MacOS"), { recursive: true });
  fs.mkdirSync(path.join(bundle, "Contents/Resources/app"), {
    recursive: true,
  });
  fs.writeFileSync(
    path.join(bundle, "Contents/Resources/app/package.json"),
    JSON.stringify({ version }),
  );
  fs.writeFileSync(
    path.join(bundle, "Contents/Info.plist"),
    JSON.stringify({
      CFBundleShortVersionString: version,
      CFBundleVersion: version,
    }),
  );
  return bundle;
}

/** releases 拿到这个服务自己的地址，下载地址就能指回它自己 */
async function serveReleases(
  releases: (base: string) => unknown,
  files: Record<string, Buffer> = {},
  status = 200,
  downloads: string[] = [],
): Promise<{ api: string; base: string; close(): void }> {
  let base = "";
  const server = http.createServer((req, res) => {
    const url = req.url ?? "";
    const file = files[url];
    if (file) {
      downloads.push(url);
      res.writeHead(200, { "content-length": file.length }).end(file);
      return;
    }
    if (req.url?.startsWith("/repos/o/r/releases")) {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(releases(base)));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  // 测试断言失败时走不到 close：别让这个服务把测试进程挂住不退
  server.unref();
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}`;
  return {
    api: base,
    base,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

function updater(
  over: Partial<UpdaterDeps>,
  states: UpdateState[] = [],
): Updater {
  return new Updater({
    currentVersion: "0.1.0",
    build: {
      repo: "o/r",
      apiBase: "http://127.0.0.1:1",
      shell: null,
      packaged: true,
    },
    cacheDir: tmp(),
    bundle: null,
    arch: "arm64",
    onChange: (s) => states.push(s),
    quit: () => {},
    relaunch: () => {},
    ...over,
  });
}

const release = (version: string, base: string) => ({
  tag_name: `v${version}`,
  body: `改了 ${version}`,
  published_at: "",
  html_url: "",
  assets: [
    {
      name: `Deskmate-${version}-darwin-arm64.zip`,
      browser_download_url: `${base}/dl/${version}.zip`,
      size: 0,
    },
  ],
});

test("没配置发布地址：不去查，界面显示未配置", async () => {
  const u = updater({
    build: {
      repo: null,
      apiBase: "http://127.0.0.1:1",
      shell: null,
      packaged: false,
    },
  });
  const state = await u.check();
  assert.equal(state.info.repo, null);
  assert.equal(state.info.checkError, null);
  assert.equal(state.info.checkedAt, null);
});

test("查到新版：列出中间每一版的说明", async () => {
  const s = await serveReleases((b) => [
    release("0.1.2", b),
    release("0.1.1", b),
    release("0.1.0", b),
  ]);
  const state = await updater({
    build: { repo: "o/r", apiBase: s.api, shell: null, packaged: true },
  }).check();
  s.close();
  assert.equal(state.info.latestVersion, "0.1.2");
  assert.equal(state.info.hasUpdate, true);
  assert.deepEqual(
    state.info.pending.map((n) => n.version),
    ["0.1.2", "0.1.1"],
  );
  assert.equal(state.info.checking, false);
});

test("上次更新失败的提示，再查成功后收掉（发布后接口还是旧列表时点了更新）", async () => {
  let list = ["0.1.0"];
  const s = await serveReleases((b) => list.map((v) => release(v, b)));
  const u = updater({
    build: { repo: "o/r", apiBase: s.api, shell: null, packaged: true },
  });
  await u.check();
  assert.equal(u.apply().progress.phase, "failed");
  list = ["0.1.1", "0.1.0"];
  const state = await u.check();
  s.close();
  assert.equal(state.info.hasUpdate, true);
  assert.equal(state.progress.phase, "idle");
  assert.equal(state.progress.error, null);
});

test("正在查的时候再叫查：等同一次的结果，不另开一次", async () => {
  let hits = 0;
  const s = await serveReleases((b) => {
    hits++;
    return [release("0.2.0", b)];
  });
  const u = updater({
    build: { repo: "o/r", apiBase: s.api, shell: null, packaged: true },
  });
  const [a, b] = await Promise.all([u.check(), u.check()]);
  s.close();
  assert.equal(hits, 1);
  assert.equal(a.info.latestVersion, "0.2.0");
  assert.equal(b.info.latestVersion, "0.2.0");
});

test("仓库还没发过版：说清楚，不崩", async () => {
  const s = await serveReleases(() => ({ message: "Not Found" }), {}, 404);
  const state = await updater({
    build: { repo: "o/r", apiBase: s.api, shell: null, packaged: true },
  }).check();
  s.close();
  assert.equal(state.info.checkError?.key, "err.update.noReleases");
  assert.deepEqual(state.info.checkError?.params, { repo: "o/r" });
  assert.equal(state.info.hasUpdate, false);
});

test("开发态只提示不安装", async () => {
  const s = await serveReleases((b) => [release("0.2.0", b)]);
  const u = updater({
    build: { repo: "o/r", apiBase: s.api, shell: null, packaged: true },
    bundle: null,
  });
  await u.check();
  s.close();
  const state = u.apply();
  assert.equal(state.info.canApply, false);
  assert.equal(state.progress.phase, "failed");
  assert.equal(state.progress.error?.key, "err.update.devBuild");
});

test("一键更新：下载、解包、替换 .app，然后退出并拉起新版", async () => {
  const work = tmp();
  const bundle = fakeApp(path.join(work, "installed"), "0.1.0");
  const build = path.join(work, "build");
  fakeApp(build, "0.2.0");
  const zip = path.join(work, "new.zip");
  execFileSync("/usr/bin/ditto", [
    "-ck",
    "--keepParent",
    path.join(build, "Deskmate.app"),
    zip,
  ]);

  const files: Record<string, Buffer> = {
    "/dl/0.2.0.zip": fs.readFileSync(zip),
  };
  const s3 = await serveReleases((b) => [release("0.2.0", b)], files);
  let relaunched = "";
  let quit = false;
  const states: UpdateState[] = [];
  const u = updater(
    {
      build: { repo: "o/r", apiBase: s3.api, shell: null, packaged: true },
      bundle,
      relaunch: (b) => {
        relaunched = b;
      },
      quit: () => {
        quit = true;
      },
    },
    states,
  );
  await u.check();
  u.apply();
  for (let i = 0; i < 100 && !quit; i++)
    await new Promise((r) => setTimeout(r, 50));
  s3.close();
  const pkg = JSON.parse(
    fs.readFileSync(
      path.join(bundle, "Contents/Resources/app/package.json"),
      "utf8",
    ),
  );
  assert.equal(pkg.version, "0.2.0");
  assert.equal(relaunched, bundle);
  assert.ok(quit);
  const phases = [...new Set(states.map((x) => x.progress.phase))];
  assert.deepEqual(
    phases.filter((p) => p !== "idle"),
    ["downloading", "unpacking", "installing", "restarting"],
  );
  assert.ok(!fs.existsSync(`${bundle}.old-${process.pid}`));
});

test("下载包形状不对：不装，旧的 .app 原封不动", async () => {
  const work = tmp();
  const bundle = fakeApp(path.join(work, "installed"), "0.1.0");
  const junk = path.join(work, "junk");
  // 只缺 Deskmate 自己的 package.json：可执行文件的目录在，是别的什么 .app
  fs.mkdirSync(path.join(junk, "Deskmate.app/Contents/MacOS"), {
    recursive: true,
  });
  const zip = path.join(work, "bad.zip");
  execFileSync("/usr/bin/ditto", [
    "-ck",
    "--keepParent",
    path.join(junk, "Deskmate.app"),
    zip,
  ]);
  const files: Record<string, Buffer> = {
    "/dl/0.2.0.zip": fs.readFileSync(zip),
  };
  const s = await serveReleases((b) => [release("0.2.0", b)], files);
  const u = updater({
    build: { repo: "o/r", apiBase: s.api, shell: null, packaged: true },
    bundle,
  });
  await u.check();
  u.apply();
  for (let i = 0; i < 100 && u.state().progress.phase !== "failed"; i++) {
    await new Promise((r) => setTimeout(r, 50));
  }
  s.close();
  assert.equal(u.state().progress.phase, "failed");
  assert.equal(u.state().progress.error?.key, "err.update.badBundle");
  const pkg = JSON.parse(
    fs.readFileSync(
      path.join(bundle, "Contents/Resources/app/package.json"),
      "utf8",
    ),
  );
  assert.equal(pkg.version, "0.1.0");
});

async function runPatchRelease(
  t: TestContext,
  { badPatch = false, badFull = false } = {},
) {
  const work = tmp();
  t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const cacheDir = path.join(work, "cache");
  fs.mkdirSync(cacheDir);
  const bundle = fakeApp(path.join(work, "installed"), "0.1.0");
  const installed = path.join(bundle, "Contents/Resources/app");
  const marker = path.join(bundle, "Contents/MacOS/installed-shell");
  fs.writeFileSync(marker, "");
  const fullBundle = fakeApp(path.join(work, "build"), "0.2.0");
  const resources = path.join(fullBundle, "Contents/Resources");
  fs.mkdirSync(path.join(resources, "app/server"));
  fs.writeFileSync(path.join(resources, "app/server/index.js"), "// updated");
  const zip = path.join(work, "full.zip");
  const tgz = path.join(work, "app.tar.gz");
  execFileSync("/usr/bin/ditto", ["-ck", "--keepParent", fullBundle, zip]);
  execFileSync("/usr/bin/tar", ["-czf", tgz, "-C", resources, "app"]);
  const app = fs.readFileSync(tgz);
  const full = fs.readFileSync(zip);
  const sha256 = (file: Buffer, bad: boolean) =>
    bad ? "0".repeat(64) : createHash("sha256").update(file).digest("hex");
  const manifest = {
    version: "0.2.0",
    electron: "45.5.0",
    arch: "arm64",
    app: {
      name: "Deskmate-0.2.0-app.tar.gz",
      size: app.length,
      sha256: sha256(app, badPatch),
    },
    full: {
      name: "Deskmate-0.2.0-darwin-arm64.zip",
      size: full.length,
      sha256: sha256(full, badFull),
    },
  };
  const json = Buffer.from(JSON.stringify(manifest));
  const downloads: string[] = [];
  const server = await serveReleases(
    (base) => {
      const r = release(manifest.version, base);
      r.assets.push(
        {
          name: "Deskmate-0.2.0-manifest.json",
          size: json.length,
          browser_download_url: `${base}/manifest`,
        },
        {
          name: manifest.app.name,
          size: app.length,
          browser_download_url: `${base}/app`,
        },
      );
      return [r];
    },
    { "/manifest": json, "/app": app, "/dl/0.2.0.zip": full },
    200,
    downloads,
  );
  t.after(() => server.close());

  const states: UpdateState[] = [];
  const signed: string[] = [];
  const u = updater(
    {
      build: { repo: "o/r", apiBase: server.api, shell: null, packaged: true },
      bundle,
      cacheDir,
      electronVersion: manifest.electron,
      signBundle: async (target) => {
        signed.push(target);
      },
    },
    states,
  );
  await u.check();
  assert.deepEqual(downloads.splice(0), ["/manifest"]);
  u.apply();
  for (let i = 0; i < 100; i++) {
    if (["failed", "restarting"].includes(u.state().progress.phase)) break;
    await new Promise((r) => setTimeout(r, 25));
  }
  return {
    state: u.state(),
    states,
    downloads,
    signed,
    bundle,
    marker,
    installed,
    manifest,
    cacheDir,
  };
}

test("同版本 Electron 只下载小包，替换 app 后进入 restarting", async (t) => {
  const result = await runPatchRelease(t);
  assert.equal(result.state.plan, "patch");
  assert.equal(result.state.progress.phase, "restarting");
  assert.equal(result.state.progress.total, result.manifest.app.size);
  assert.deepEqual(result.downloads, ["/app"]);
  assert.deepEqual(result.signed, [result.bundle]);
  assert.equal(
    fs.readFileSync(path.join(result.installed, "server/index.js"), "utf8"),
    "// updated",
  );
  assert.ok(fs.existsSync(result.marker));
  assert.deepEqual(
    [...new Set(result.states.map((s) => s.progress.phase))],
    ["idle", "downloading", "unpacking", "installing", "restarting"],
  );
});

test("小包 SHA-256 不符时只退整包一次，并显示整包进度", async (t) => {
  const result = await runPatchRelease(t, { badPatch: true });
  assert.deepEqual(result.downloads, ["/app", "/dl/0.2.0.zip"]);
  assert.equal(result.state.plan, "full");
  assert.equal(result.state.progress.phase, "restarting");
  assert.equal(result.state.progress.total, result.manifest.full.size);
  assert.ok(
    result.states.some(
      (s) => s.progress.message?.key === "update.progress.fallbackFull",
    ),
  );
  assert.ok(!fs.existsSync(result.marker));
});

test("退回的整包 SHA-256 也不符时报 updateChecksum 并删除半成品", async (t) => {
  const result = await runPatchRelease(t, { badPatch: true, badFull: true });
  assert.deepEqual(result.downloads, ["/app", "/dl/0.2.0.zip"]);
  assert.equal(result.state.progress.phase, "failed");
  assert.equal(result.state.progress.error?.key, "err.update.checksum");
  assert.deepEqual(fs.readdirSync(result.cacheDir), []);
  assert.ok(fs.existsSync(result.marker));
});
