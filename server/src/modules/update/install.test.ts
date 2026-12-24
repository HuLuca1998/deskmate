import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { bundleOf, relaunchAfterExit, replace } from "./install.ts";

test("认得出自己在不在 .app 里", () => {
  assert.equal(
    bundleOf("/Applications/Deskmate.app/Contents/MacOS/Electron"),
    "/Applications/Deskmate.app",
  );
  assert.equal(
    bundleOf("/Users/x/My Apps/Deskmate.app/Contents/MacOS/Electron"),
    "/Users/x/My Apps/Deskmate.app",
  );
  // 开发态：node_modules 里的 Electron.app 也是 .app，但那不是我们的包，由调用方用 app.isPackaged 挡
  assert.equal(bundleOf("/usr/local/bin/node"), null);
});

/**
 * 造一个假的 .app：MacOS/Deskmate 是个睡 20 秒的脚本；假的 open 前 fails 次什么都不起，之后把它起起来。
 * 脚本里不用 exec：exec 之后进程的命令行变成 sleep，按路径就找不到它了，只剩 exec 之前那几毫秒能被看见——
 * 机器忙的时候（2026-12-10：同时有别的构建在跑）那一下错过去，测试就红。
 */
function fakeApp(fails: number) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dm-relaunch-"));
  const bundle = path.join(root, "My Apps", "Deskmate.app");
  fs.mkdirSync(path.join(bundle, "Contents", "MacOS"), { recursive: true });
  const exe = path.join(bundle, "Contents", "MacOS", "Deskmate");
  fs.writeFileSync(exe, "#!/bin/sh\nsleep 20\n", { mode: 0o755 });
  const count = path.join(root, "count");
  const opener = path.join(root, "open");
  fs.writeFileSync(
    opener,
    `#!/bin/sh\nn=$(cat "${count}" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "${count}"\nif [ $n -le ${fails} ]; then echo "LSOpen failed -600" >&2; exit 1; fi\n"$1/Contents/MacOS/Deskmate" >/dev/null 2>&1 &\n`,
    { mode: 0o755 },
  );
  return {
    root,
    bundle,
    exe,
    opener,
    count,
    log: path.join(root, "relaunch.log"),
  };
}

/** 跑完 relaunch 的 sh，回它的退出码 */
function relaunch(
  app: ReturnType<typeof fakeApp>,
  pid: number,
): Promise<number | null> {
  const child = relaunchAfterExit(app.bundle, pid, {
    log: app.log,
    opener: app.opener,
    checks: 4,
    pause: 0.1,
    tick: 0.1,
  });
  return new Promise((resolve) => child.on("exit", (code) => resolve(code)));
}

const stopApp = (exe: string) => spawnSync("/usr/bin/pkill", ["-f", "--", exe]);

test("拉起新版：等旧进程退出才开，开了确认真在跑；每一步记进日志", async () => {
  const app = fakeApp(0);
  const old = spawn("/bin/sleep", ["0.6"]);
  const started = Date.now();
  const code = await relaunch(app, old.pid ?? 0);
  stopApp(app.exe);
  assert.equal(code, 0);
  assert.ok(Date.now() - started >= 600, "旧进程还在时不开");
  const log = fs.readFileSync(app.log, "utf8");
  assert.match(
    log,
    /waiting for pid \d+ to exit, then open .*My Apps\/Deskmate\.app/,
  );
  assert.match(log, /open try 1 exit 0/);
  assert.match(log, /new version is running/);
  assert.equal(
    fs.readFileSync(app.count, "utf8").trim(),
    "1",
    "起来了就不再开",
  );
});

test("拉起新版：open 失败、新版没起来就再开；开了 5 次都起不来记下放弃", async () => {
  const flaky = fakeApp(2);
  const code = await relaunch(flaky, 999_999);
  stopApp(flaky.exe);
  assert.equal(code, 0);
  const log = fs.readFileSync(flaky.log, "utf8");
  assert.match(log, /open try 1 exit 1 LSOpen failed -600/);
  assert.match(log, /open try 3 exit 0/);
  assert.match(log, /new version is running/);
  const dead = fakeApp(99);
  assert.equal(await relaunch(dead, 999_999), 1);
  const gaveUp = fs.readFileSync(dead.log, "utf8");
  assert.match(gaveUp, /open try 5 exit 1/);
  assert.match(gaveUp, /gave up: new version did not start/);
  assert.equal(fs.readFileSync(dead.count, "utf8").trim(), "5");
});

test("换进新版：成功后原位是新的、旁边不留半成品；新版拷不出来时旧的原样留在原位", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dm-replace-"));
  const bundle = path.join(root, "Deskmate.app");
  const fresh = path.join(root, "unpacked", "Deskmate.app");
  for (const [dir, mark] of [
    [bundle, "old"],
    [fresh, "new"],
  ] as const) {
    fs.mkdirSync(path.join(dir, "Contents"), { recursive: true });
    fs.writeFileSync(path.join(dir, "Contents", "mark"), mark);
  }
  await replace(fresh, bundle);
  assert.equal(
    fs.readFileSync(path.join(bundle, "Contents", "mark"), "utf8"),
    "new",
  );
  assert.deepEqual(fs.readdirSync(root).sort(), ["Deskmate.app", "unpacked"]);
  // 新版拷不出来（来源不在）：旧的一步都没被挪动
  fs.writeFileSync(path.join(bundle, "Contents", "mark"), "current");
  await assert.rejects(replace(path.join(root, "nope.app"), bundle));
  assert.equal(
    fs.readFileSync(path.join(bundle, "Contents", "mark"), "utf8"),
    "current",
  );
  assert.deepEqual(fs.readdirSync(root).sort(), ["Deskmate.app", "unpacked"]);
});
