import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { Updater } from "../modules/update/updater.ts";
import {
  FAKE_FULL_SIZE,
  FAKE_PATCH_SIZE,
  FAKE_UPDATE_VERSION,
  fakeUpdateRelease,
} from "./update-double.ts";

async function run(kind: "patch" | "full", t: import("node:test").TestContext) {
  const scratch = fs.mkdtempSync(
    path.join(os.tmpdir(), "deskmate-upd-double-"),
  );
  const fake = await fakeUpdateRelease(scratch, kind, "arm64");
  t.after(() => {
    fake.close();
    fs.rmSync(scratch, { recursive: true, force: true });
  });
  let quit = false;
  const u = new Updater({
    currentVersion: "0.3.5",
    build: fake.build,
    cacheDir: path.join(scratch, "cache"),
    bundle: fake.bundle,
    arch: "arm64",
    onChange: () => {},
    quit: () => {
      quit = true;
    },
    relaunch: () => {},
  });
  fs.mkdirSync(path.join(scratch, "cache"));
  return { u, state: await u.check(), quitted: () => quit };
}

test("假发布页（--seed=update）：有新版，预告小更新和小包大小", async (t) => {
  const { state } = await run("patch", t);
  assert.equal(state.info.hasUpdate, true);
  assert.equal(state.info.latestVersion, FAKE_UPDATE_VERSION);
  assert.deepEqual(state.info.next, { plan: "patch", size: FAKE_PATCH_SIZE });
});

test("假发布页（--seed=update-full）：指纹不同，预告完整更新和整包大小", async (t) => {
  const { state } = await run("full", t);
  assert.deepEqual(state.info.next, { plan: "full", size: FAKE_FULL_SIZE });
});

test("假发布页：页面上点了更新只会下载失败，不替换、不退出", async (t) => {
  const { u, quitted } = await run("patch", t);
  u.apply();
  for (let i = 0; i < 100 && u.state().progress.phase !== "failed"; i++)
    await new Promise((r) => setTimeout(r, 20));
  assert.equal(u.state().progress.phase, "failed");
  assert.equal(quitted(), false);
});
