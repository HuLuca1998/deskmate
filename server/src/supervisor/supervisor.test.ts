import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { readStartTime } from "./reap.ts";
import { type SupervisedChild, Supervisor } from "./supervisor.ts";

const IDLE = "setInterval(() => {}, 1000)";
const IGNORE_TERM = `process.on("SIGTERM", () => {}); console.log("ready"); ${IDLE}`;

function setup(t: TestContext, runFile?: string): Supervisor {
  const supervisor = new Supervisor(runFile ? { runFile } : {});
  t.after(() => supervisor.stopAll(100));
  return supervisor;
}

function launch(
  supervisor: Supervisor,
  key: string,
  script: string,
): SupervisedChild {
  return supervisor.spawn({
    key,
    kind: "agent",
    command: process.execPath,
    args: ["-e", script],
    env: {},
  });
}

async function stdout(child: SupervisedChild): Promise<string> {
  assert.ok(child.proc.stdout);
  const [chunk] = await once(child.proc.stdout, "data");
  return String(chunk).trim();
}

function detail(child: SupervisedChild): Promise<string> {
  return new Promise((resolve) => child.onExit(resolve));
}

function pidOf(child: SupervisedChild): number {
  assert.ok(child.proc.pid);
  return child.proc.pid;
}

async function until(assertion: () => unknown): Promise<void> {
  const deadline = performance.now() + 1000;
  while (true) {
    try {
      await assertion();
      return;
    } catch (err) {
      if (performance.now() >= deadline) throw err;
      await delay(20);
    }
  }
}

test("stop 给整个进程组发信号，子进程和孙进程都退出", {
  timeout: 5000,
}, async (t) => {
  const supervisor = setup(t);
  const parent = launch(
    supervisor,
    "parent",
    `
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, ["-e", ${JSON.stringify(IDLE)}]);
    console.log(child.pid);
    ${IDLE}
  `,
  );
  const grandchild = Number(await stdout(parent));
  assert.ok(Number.isSafeInteger(grandchild) && grandchild > 1);
  t.after(async () => {
    try {
      process.kill(grandchild, "SIGKILL");
    } catch (err) {
      assert.equal((err as NodeJS.ErrnoException).code, "ESRCH");
    }
    await until(() =>
      assert.throws(() => process.kill(grandchild, 0), { code: "ESRCH" }),
    );
  });
  process.kill(grandchild, 0);
  await parent.stop(300);
  assert.throws(() => process.kill(pidOf(parent), 0), { code: "ESRCH" });
  await until(() =>
    assert.throws(() => process.kill(grandchild, 0), { code: "ESRCH" }),
  );
});

test("领头进程自己崩了：组里它起的孙进程也被收掉", {
  timeout: 5000,
}, async (t) => {
  const supervisor = setup(t);
  const parent = launch(
    supervisor,
    "crashy",
    `
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, ["-e", ${JSON.stringify(IDLE)}]);
    console.log(child.pid);
    setTimeout(() => process.exit(3), 200);
  `,
  );
  const grandchild = Number(await stdout(parent));
  assert.ok(Number.isSafeInteger(grandchild) && grandchild > 1);
  t.after(() => {
    try {
      process.kill(grandchild, "SIGKILL");
    } catch {
      // 已经没了
    }
  });
  process.kill(grandchild, 0);
  assert.match(await detail(parent), /exit 3/);
  const deadline = performance.now() + 2500;
  let alive = true;
  while (alive && performance.now() < deadline) {
    try {
      process.kill(grandchild, 0);
      await delay(50);
    } catch {
      alive = false;
    }
  }
  assert.equal(alive, false, "孙进程还活着");
});

test("stop 等 300ms 宽限期后用 SIGKILL 停掉忽略 SIGTERM 的进程", {
  timeout: 5000,
}, async (t) => {
  const child = launch(setup(t), "stubborn", IGNORE_TERM);
  assert.equal(await stdout(child), "ready");
  const started = performance.now();
  await child.stop(300);
  const elapsed = performance.now() - started;
  assert.ok(elapsed >= 285 && elapsed < 500, `stop took ${elapsed}ms`);
  assert.equal(await detail(child), "exit SIGKILL");
  assert.throws(() => process.kill(pidOf(child), 0), { code: "ESRCH" });
});

test("stopAll 并行停三个忽略 SIGTERM 的进程", { timeout: 5000 }, async (t) => {
  const supervisor = setup(t);
  const children = ["one", "two", "three"].map((key) =>
    launch(supervisor, key, IGNORE_TERM),
  );
  assert.deepEqual(await Promise.all(children.map(stdout)), [
    "ready",
    "ready",
    "ready",
  ]);
  const started = performance.now();
  await supervisor.stopAll(300);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 600, `stopAll took ${elapsed}ms`);
  for (const child of children) {
    assert.equal(await detail(child), "exit SIGKILL");
    assert.throws(() => process.kill(pidOf(child), 0), { code: "ESRCH" });
  }
});

test("runFile 记录两个活进程，退出后逐一移除", { timeout: 5000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "deskmate-supervisor-"));
  const runFile = join(dir, "run", "children.json");
  const supervisor = setup(t, runFile);
  t.after(() => rm(dir, { recursive: true, force: true }));
  const one = launch(supervisor, "one", IDLE);
  const two = launch(supervisor, "two", IDLE);
  const read = async () => JSON.parse(await readFile(runFile, "utf8"));
  const entries = await Promise.all(
    [one, two].map(async (child) => {
      const pid = pidOf(child);
      const started = await readStartTime(pid);
      assert.ok(started);
      return { key: child.info().key, pid, started };
    }),
  );
  await until(async () =>
    assert.deepEqual(await read(), {
      version: 1,
      owner: process.pid,
      children: entries,
    }),
  );
  await one.stop();
  await until(async () =>
    assert.deepEqual((await read()).children, entries.slice(1)),
  );
  await supervisor.stopAll();
  assert.deepEqual((await read()).children, []);
});

test("命令不存在时报告退出原因并留下 exited 记录", {
  timeout: 5000,
}, async (t) => {
  const supervisor = setup(t);
  const child = supervisor.spawn({
    key: "missing",
    kind: "agent",
    command: "/nonexistent/deskmate-supervisor-test",
    args: [],
    env: {},
  });
  const reason = await detail(child);
  assert.match(reason, /ENOENT/);
  assert.equal(await detail(child), reason);
  assert.equal(supervisor.list().length, 1);
  assert.equal(supervisor.list()[0]?.state, "exited");
  assert.equal(supervisor.list()[0]?.exit, reason);
});

test("同名替换停止旧进程，变更通知和 stderr 尾行可查询", {
  timeout: 5000,
}, async (t) => {
  const supervisor = setup(t);
  const changes: string[] = [];
  const unsubscribe = supervisor.onChange(() => {
    changes.push(
      supervisor
        .list()
        .map(({ state }) => state)
        .join(","),
    );
  });
  const old = launch(supervisor, "same", IGNORE_TERM);
  assert.equal(await stdout(old), "ready");
  const next = launch(
    supervisor,
    "same",
    `
    for (let i = 1; i <= 24; i++) console.error("line " + i);
    process.exitCode = 7;
  `,
  );
  await until(() => assert.equal(old.info().state, "exited"));
  assert.equal(await detail(old), "exit SIGKILL");
  assert.equal(await detail(next), "line 21\nline 22\nline 23\nline 24");
  unsubscribe();
  assert.equal(changes.length, 4);
  assert.equal(changes[0], "running");
  assert.equal(next.info().stderrTail.split("\n").length, 20);
  assert.ok(next.info().stderrTail.startsWith("line 5\n"));
  assert.equal(next.info().exit, "exit 7");
});
