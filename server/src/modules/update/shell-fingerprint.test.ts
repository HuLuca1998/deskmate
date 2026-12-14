import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

test("外壳指纹忽略应用、签名和版本，保留权限、资源、链接和执行位", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "shell-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const script = path.resolve(
    import.meta.dirname,
    "../../../../scripts/shell-fingerprint.mjs",
  );
  const hash = () =>
    execFileSync(process.execPath, [script, root], { encoding: "utf8" }).trim();
  const res = path.join(root, "Contents/Resources");
  const icon = path.join(res, "electron.icns");
  const plist = (version: string, permission: string) =>
    fs.writeFileSync(
      path.join(root, "Contents/Info.plist"),
      JSON.stringify({
        CFBundleVersion: version,
        CFBundleShortVersionString: version,
        NSCameraUsageDescription: permission,
      }),
    );
  fs.mkdirSync(path.join(res, "app"), { recursive: true });
  fs.writeFileSync(icon, "old", { mode: 0o644 });
  plist("1", "old");
  const first = hash();
  assert.match(first, /^[a-f0-9]{64}$/);
  fs.writeFileSync(path.join(res, "app/index.js"), "new");
  fs.mkdirSync(path.join(res, "_CodeSignature"));
  assert.equal(hash(), first);
  plist("2", "old");
  assert.equal(hash(), first);
  plist("2", "new");
  const second = hash();
  assert.notEqual(second, first);
  fs.writeFileSync(icon, "new");
  const third = hash();
  assert.notEqual(third, second);
  fs.mkdirSync(path.join(res, "media-control"));
  const empty = hash();
  assert.notEqual(empty, third);
  const bin = path.join(res, "media-control/bin");
  fs.writeFileSync(bin, "tool", { mode: 0o644 });
  const fourth = hash();
  assert.notEqual(fourth, empty);
  fs.chmodSync(bin, 0o755);
  assert.notEqual(hash(), fourth);
  const link = path.join(res, "current");
  fs.symlinkSync("missing", link);
  const linked = hash();
  fs.unlinkSync(link);
  fs.symlinkSync("other", link);
  assert.notEqual(hash(), linked);
});
