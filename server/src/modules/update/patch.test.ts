import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { replaceApp, unpackApp } from "./patch.ts";

const mkApp = (dir: string, version: string): void => {
  fs.mkdirSync(path.join(dir, "server"), { recursive: true });
  fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ version }));
  fs.writeFileSync(path.join(dir, "server/index.js"), "");
};

test("小包解包并替换 Resources/app，签名时备份已移出 bundle", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upd-patch-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const bundle = path.join(dir, "Deskmate.app");
  const app = path.join(bundle, "Contents/Resources/app");
  mkApp(app, "0.1.0");
  const plist = path.join(bundle, "Contents/Info.plist");
  fs.writeFileSync(
    plist,
    JSON.stringify({
      CFBundleShortVersionString: "0.1.0",
      CFBundleVersion: "1",
      keep: true,
    }),
  );
  mkApp(path.join(dir, "app"), "0.2.0");
  const archive = path.join(dir, "app.tar.gz");
  execFileSync("/usr/bin/tar", ["-czf", archive, "-C", dir, "app"]);

  const fresh = await unpackApp(archive, path.join(dir, "staged"));
  let atSign: unknown;
  const signed: string[] = [];
  await replaceApp(fresh, bundle, "0.2.0", async (target) => {
    atSign = JSON.parse(
      execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", plist], {
        encoding: "utf8",
      }),
    );
    if (fs.readdirSync(path.dirname(app)).join() === "app") signed.push(target);
  });
  assert.deepEqual(atSign, {
    CFBundleShortVersionString: "0.2.0",
    CFBundleVersion: "0.2.0",
    keep: true,
  });
  assert.deepEqual(signed, [bundle]);
  assert.equal(
    fs.readFileSync(path.join(app, "package.json"), "utf8"),
    '{"version":"0.2.0"}',
  );
  assert.ok(
    !fs.readdirSync(dir).some((name) => name.startsWith(".deskmate-update-")),
  );
});

test("小包缺 server/index.js 时拒绝安装", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upd-patch-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  mkApp(path.join(dir, "app"), "0.2.0");
  fs.unlinkSync(path.join(dir, "app/server/index.js"));
  const archive = path.join(dir, "app.tar.gz");
  execFileSync("/usr/bin/tar", ["-czf", archive, "-C", dir, "app"]);
  await assert.rejects(
    unpackApp(archive, path.join(dir, "staged")),
    (err) => err instanceof ApiError && err.def === ERRORS.updateBadBundle,
  );
});

test("旧 app 挪开后新目录安装失败，旧 app 被挪回", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upd-patch-"));
  t.after(() => fs.rmSync(dir, { force: true, recursive: true }));
  const bundle = path.join(dir, "Deskmate.app");
  const app = path.join(bundle, "Contents/Resources/app");
  mkApp(app, "0.1.0");
  let signed = false;
  await assert.rejects(
    replaceApp(path.join(dir, "missing"), bundle, "0.2.0", async () => {
      signed = true;
    }),
    (err) => err instanceof ApiError && err.def === ERRORS.updateReplace,
  );
  assert.equal(
    fs.readFileSync(path.join(app, "package.json"), "utf8"),
    '{"version":"0.1.0"}',
  );
  assert.equal(signed, false);
  assert.deepEqual(fs.readdirSync(path.dirname(app)), ["app"]);
});

test("plutil 写入失败时回滚旧 app，跳过签名", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "upd-plist-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bundle = path.join(dir, "Deskmate.app");
  const app = path.join(bundle, "Contents/Resources/app");
  const fresh = path.join(dir, "fresh");
  mkApp(app, "0.1.0");
  mkApp(fresh, "0.2.0");
  const plist = path.join(bundle, "Contents/Info.plist");
  fs.writeFileSync(plist, "broken");
  let signed = false;
  await assert.rejects(
    replaceApp(fresh, bundle, "0.2.0", async () => {
      signed = true;
    }),
    (err) => err instanceof ApiError && err.def === ERRORS.updateReplace,
  );
  assert.equal(signed, false);
  assert.equal(fs.readFileSync(plist, "utf8"), "broken");
  assert.equal(
    fs.readFileSync(path.join(app, "package.json"), "utf8"),
    '{"version":"0.1.0"}',
  );
});
