import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setImmediate as tick } from "node:timers/promises";
import { ApiError } from "../../contract/api/errors.ts";
import { readPluginList } from "../../contract/plugins/info.ts";
import { EventHub } from "../../http/events-hub.ts";
import { systemGit } from "../../plugins/git.ts";
import { handlePluginApi } from "../../plugins/plugin-api.ts";
import { JsonFile } from "../../store/json-file.ts";
import { RestartPolicy, settleWithin } from "./restart.ts";
import { PluginService } from "./service.ts";
import { PluginState } from "./state.ts";

const raw = {
  id: "sample",
  name: "sample",
  description: "d",
  version: "1.0.0",
  engines: { deskmate: "^1.6" },
  main: "main.js",
};
function fixture(
  t: { after(fn: () => Promise<void>): void },
  stop: (
    id?: string,
    opts?: { graceful?: boolean },
  ) => Promise<void> = async () => {},
  stopped = () => {},
) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-restart-"));
  fs.mkdirSync(path.join(root, "sample"));
  fs.writeFileSync(
    path.join(root, "sample", "deskmate-plugin.json"),
    JSON.stringify(raw),
  );
  fs.writeFileSync(path.join(root, "sample", "main.js"), "");
  const records = new JsonFile(root, "registry");
  records.write({
    plugins: [
      {
        id: "sample",
        source: "/source",
        commit: "a".repeat(40),
        enabled: true,
      },
    ],
  });
  records.flush();
  const events = new EventHub();
  const seen: unknown[] = [];
  events.subscribe((e) => {
    if (e.type === "plugins.failed") seen.push(e.payload);
  });
  const state = new PluginState({}, events);
  const starts: string[] = [];
  const logs: string[] = [];
  const service = new PluginService({
    root,
    records,
    git: systemGit,
    state,
    events,
    hosts: {
      start(id) {
        starts.push(id);
      },
      stop,
    },
    lifecycle: { stopped, removed() {} },
    log: (line) => logs.push(line),
  });
  service.startAll();
  t.after(async () => {
    await service.stopAll();
    state.flush();
    records.flush();
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { service, state, starts, seen, logs, root };
}

test("B7 RestartPolicy 退避、十分钟窗口与 reset", () => {
  const p = new RestartPolicy();
  assert.deepEqual(
    [0, 1, 2, 3].map((n) => p.record("a", n)),
    [1000, 5000, 30000, null],
  );
  assert.equal(p.record("a", 600_004), 1000);
  p.reset("a");
  assert.equal(p.record("a", 600_005), 1000);
});

test("B6 收尾回调一秒完成、挂住三秒、抛错立即结束", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  let done = false;
  const first = settleWithin(
    () => new Promise((resolve) => setTimeout(resolve, 1000)),
  ).then(() => {
    done = true;
  });
  await Promise.resolve();
  t.mock.timers.tick(999);
  await Promise.resolve();
  assert.equal(done, false);
  t.mock.timers.tick(1);
  await first;
  assert.equal(Date.now(), 1000);
  done = false;
  const stuck = settleWithin(() => new Promise(() => {})).then(() => {
    done = true;
  });
  await Promise.resolve();
  t.mock.timers.tick(2999);
  await Promise.resolve();
  assert.equal(done, false);
  t.mock.timers.tick(1);
  await stuck;
  assert.equal(Date.now(), 4000);
  await settleWithin(async () => {
    throw new Error("broken");
  });
  assert.equal(Date.now(), 4000);
});

test("B6 收尾期间 saveData 成功，同 id 只停一次，结束才关流改状态", async (t) => {
  let finish = () => {};
  let stopCalls = 0;
  let stopped = false;
  const f = fixture(
    t,
    () => {
      stopCalls++;
      if (stopCalls > 1) return Promise.resolve();
      return new Promise<void>((resolve) => {
        finish = resolve;
      });
    },
    () => {
      stopped = true;
    },
  );
  const disabling = f.service.setEnabled("sample", false);
  const duplicate = f.service.setEnabled("sample", false);
  try {
    assert.equal(stopCalls, 1);
    assert.equal(stopped, false);
    assert.equal(readPluginList(f.service.list())[0]?.status, "running");
    const reply = await handlePluginApi(
      new Request("deskmate-plugin://sample/__api/v1/saveData", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: { saved: true } }),
      }),
      "sample",
      f,
    );
    assert.equal(((await reply.json()) as { code: number }).code, 0);
    assert.deepEqual(f.state.data("sample"), { saved: true });
  } finally {
    finish();
    await Promise.all([disabling, duplicate]);
  }
  finish();
  await Promise.all([disabling, duplicate]);
  assert.equal(stopped, true);
  assert.equal(readPluginList(f.service.list())[0]?.status, "disabled");
  // 清理钩子再次 stopAll 时也要能完成。
  const all = f.service.stopAll();
  finish();
  await all;
});

test("B7 三次按 1/5/30 秒重启，第四次停在 error 并发布 plugins.failed", async (t) => {
  const f = fixture(t);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  for (const [index, delay] of [1000, 5000, 30000].entries()) {
    f.service.fail("sample", "crashed");
    assert.equal(
      readPluginList(f.service.list())[0]?.retryAt,
      Date.now() + delay,
    );
    t.mock.timers.tick(delay - 1);
    await tick();
    assert.equal(f.starts.length, index + 1);
    t.mock.timers.tick(1);
    await tick();
    assert.equal(f.starts.length, index + 2);
    assert.equal(readPluginList(f.service.list())[0]?.status, "running");
  }
  f.service.fail("sample", "fourth");
  await tick();
  t.mock.timers.tick(100_000);
  await tick();
  assert.equal(f.starts.length, 4);
  assert.equal(readPluginList(f.service.list())[0]?.status, "error");
  assert.equal(readPluginList(f.service.list())[0]?.retryAt, undefined);
  assert.deepEqual(f.seen, [{ id: "sample", error: "fourth" }]);
});

test("B6 崩溃、卡死直接关，不等收尾；主人停用才等收尾", async (t) => {
  const calls: (boolean | undefined)[] = [];
  const f = fixture(t, async (_id?: string, opts?: { graceful?: boolean }) => {
    calls.push(opts?.graceful);
  });
  f.service.fail("sample", "process gone: crashed");
  await tick();
  assert.deepEqual(calls, [false]);
  await f.service.restart("sample");
  assert.equal(calls.length, 2);
  assert.notEqual(calls[1], false);
});

test("B7 停用取消自动重启，手动 restart 清历史；runtime 只记日志", async (t) => {
  const f = fixture(t);
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  f.service.fail("sample", "one");
  await f.service.setEnabled("sample", false);
  t.mock.timers.tick(1000);
  await tick();
  assert.equal(f.starts.length, 1);
  await assert.rejects(f.service.restart("sample"), ApiError);
  await f.service.setEnabled("sample", true);
  f.service.fail("sample", "two");
  await f.service.restart("sample");
  f.service.fail("sample", "three");
  assert.equal(readPluginList(f.service.list())[0]?.retryAt, Date.now() + 1000);
  await f.service.restart("sample");
  f.service.reportError("sample", "promise rejected", "runtime");
  assert.equal(readPluginList(f.service.list())[0]?.status, "running");
  assert.ok(f.logs.includes("[plugin sample] runtime: promise rejected"));
  t.mock.timers.tick(30_000);
  await tick();
  assert.equal(f.starts.length, 4);
});

test("B8 已安装 >=1.0 仍加载，新检查拒绝 >=1.0 和 *，接受 ^1.6", async (t) => {
  const f = fixture(t);
  const manifest = path.join(f.root, "sample", "deskmate-plugin.json");
  fs.writeFileSync(
    manifest,
    JSON.stringify({ ...raw, engines: { deskmate: ">=1.0" } }),
  );
  await f.service.setEnabled("sample", false);
  await f.service.setEnabled("sample", true);
  assert.equal(readPluginList(f.service.list())[0]?.status, "running");
  // inspect 使用真实 git clone，来源仍是系统临时目录中的真实仓库。
  const { execFileSync } = await import("node:child_process");
  const source = path.join(f.root, "source");
  fs.mkdirSync(source);
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: source, stdio: "ignore" });
  git("init", "-q");
  for (const range of [">=1.0", "*", "^1.6"]) {
    fs.writeFileSync(
      path.join(source, "deskmate-plugin.json"),
      JSON.stringify({ ...raw, id: "other", engines: { deskmate: range } }),
    );
    fs.writeFileSync(path.join(source, "main.js"), "");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", range);
    if (range === "^1.6") await f.service.inspect(source, undefined);
    else
      await assert.rejects(
        f.service.inspect(source, undefined),
        (e: unknown) =>
          e instanceof ApiError && e.params.field === "engines.deskmate",
      );
  }
});
