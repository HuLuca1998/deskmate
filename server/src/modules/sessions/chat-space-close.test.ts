import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { StoredSession } from "../../chat/store.ts";
import type { SpaceReport } from "../../contract/chat/views.ts";
import { keptSpaces } from "./chat-space.ts";
import { setup, until } from "./harness.test.ts";
import type { ChatSpaces } from "./service-core.ts";

/**
 * 归档时清对话工作区（adr-031 §5，product.md 第 147 条「干净才自动清」）接到会话上：
 * 干净就删、不干净留着并说明；取消归档后工作区没了就重开；留着的清单只列没在用的；删除只认工作区根下面的。
 * 查得对不对由 chat-worktree-clean.test.ts 用真 git 测，这里用可以设结果的假实现。
 */

function fake(state: SpaceReport["state"]) {
  const removed: { dir: string; force: boolean }[] = [];
  const opened: string[] = [];
  /** 打开后再开就开不出来（分支重名之类） */
  const broken = { open: false };
  let root = "";
  const report: { r: SpaceReport } = {
    r: {
      state,
      branch: "deskmate/x",
      changes: state === "dirty" ? [" M a.txt"] : [],
      commits: state === "unmerged" ? ["wip"] : [],
    },
  };
  const s: ChatSpaces = {
    async open(repo, key, base) {
      if (broken.open) return undefined;
      root = path.join(repo, ".spaces");
      const dir = path.join(root, key);
      fs.mkdirSync(dir, { recursive: true });
      opened.push(dir);
      return {
        dir,
        branch: `deskmate/${key.split("/").pop()}`,
        base: base ?? "main",
      };
    },
    rename: async () => undefined,
    inspect: async () => report.r,
    async remove(_repo, dir, _branch, force) {
      removed.push({ dir, force });
      fs.rmSync(dir, { recursive: true, force: true });
      return true;
    },
    dirs(projectId) {
      const at = path.join(root, projectId);
      return fs.existsSync(at)
        ? fs.readdirSync(at).map((n) => path.join(at, n))
        : [];
    },
    size: async () => 42,
    defaultBase: async () => "main",
  };
  return { s, removed, opened, report, broken };
}

async function archived(state: SpaceReport["state"]) {
  const f = fake(state);
  const ctx = setup(
    undefined,
    { resume: true },
    60_000,
    undefined,
    undefined,
    undefined,
    { chatSpaces: f.s },
  );
  const project = await ctx.projects.add();
  assert.ok(project);
  const meta = await ctx.sessions.create(project.id, "codex");
  await until(() =>
    ctx.sessions.list()[0]?.status === "ready" ? true : undefined,
  );
  const dir = ctx.sessions.raw(meta.id)?.cwd;
  assert.ok(dir);
  await ctx.sessions.update(meta.id, { archived: true });
  const notices = () =>
    ctx.sessions
      .get(meta.id)
      .events.flatMap((e) => (e.type === "notice" ? [e.text] : []));
  return { ...ctx, ...f, id: meta.id, project, dir, notices };
}

test("归档时干净：不强删地删掉，对话里说一声", async () => {
  const c = await archived("clean");
  assert.deepEqual(c.removed, [{ dir: c.dir, force: false }]);
  assert.ok(c.notices().some((t) => /was removed/.test(t)));
  c.sessions.shutdown();
});

for (const state of ["dirty", "unmerged", "failed"] as const)
  test(`归档时 ${state}：留着，对话里写明为什么、在哪`, async () => {
    const c = await archived(state);
    assert.deepEqual(c.removed, []);
    assert.ok(fs.existsSync(c.dir));
    const said = c.notices().find((t) => /was kept/.test(t));
    assert.ok(said?.includes(c.dir), said);
    c.sessions.shutdown();
  });

test("取消归档：工作区已经清掉了就从同一个基础分支重开，说明是新开的；还在就不动", async () => {
  const c = await archived("clean");
  assert.equal(fs.existsSync(c.dir), false);
  await c.sessions.update(c.id, { archived: false });
  assert.equal(c.opened.length, 2);
  assert.ok(fs.existsSync(c.dir));
  assert.ok(c.notices().some((t) => /new one was created/.test(t)));
  c.sessions.shutdown();
  const kept = await archived("dirty");
  await kept.sessions.update(kept.id, { archived: false });
  assert.equal(kept.opened.length, 1);
  kept.sessions.shutdown();
});

test("留着的清单：列归档对话留下的，带原因和大小；正在用的不列", async () => {
  const c = await archived("unmerged");
  const other = await c.sessions.create(c.project.id, "codex");
  const otherDir = c.sessions.raw(other.id)?.cwd;
  assert.ok(otherDir && fs.existsSync(otherDir));
  const list = await c.sessions.keptSpaces(c.project.id);
  assert.deepEqual(
    list.map((k) => ({
      dir: k.dir,
      session: k.session,
      state: k.state,
      commits: k.commits,
      sizeKb: k.sizeKb,
    })),
    [
      {
        dir: c.dir,
        session: c.id,
        state: "unmerged",
        commits: ["wip"],
        sizeKb: 42,
      },
    ],
  );
  c.sessions.shutdown();
});

test("删除留着的：强删；工作区根外面的目录、正在用的拒绝", async () => {
  const c = await archived("dirty");
  await assert.rejects(c.sessions.deleteKeptSpace(c.project.id, c.work));
  const other = await c.sessions.create(c.project.id, "codex");
  const inUse = c.sessions.raw(other.id)?.cwd;
  assert.ok(inUse);
  await assert.rejects(c.sessions.deleteKeptSpace(c.project.id, inUse));
  assert.deepEqual(await c.sessions.deleteKeptSpace(c.project.id, c.dir), []);
  assert.deepEqual(c.removed, [{ dir: c.dir, force: true }]);
  c.sessions.shutdown();
});

test("启动补清：后来变干净的清掉；还不干净的不再重复说", async () => {
  const c = await archived("dirty");
  const before = c.notices().length;
  await c.sessions.sweepSpaces();
  assert.deepEqual(c.removed, []);
  assert.equal(c.notices().length, before);
  c.report.r = { state: "clean", changes: [], commits: [] };
  await c.sessions.sweepSpaces();
  assert.deepEqual(c.removed, [{ dir: c.dir, force: false }]);
  c.sessions.shutdown();
});

test("归档后没点取消归档、直接说话：起进程前先把清掉的工作区重开，agent 在新开的工作区里干", async () => {
  const c = await archived("clean");
  assert.equal(fs.existsSync(c.dir), false);
  c.sessions.send(c.id, "hello again");
  await until(() => (c.agents.seen.cwds.length >= 2 ? true : undefined));
  assert.equal(c.opened.length, 2);
  assert.ok(fs.existsSync(c.dir));
  assert.equal(c.agents.seen.cwds.at(-1), c.dir);
  c.sessions.shutdown();
});

test("取消归档时工作区重开不出来：对话里说清楚、记着的工作区拿掉，不是标着工作区却悄悄在项目目录里干", async () => {
  const c = await archived("clean");
  assert.equal(fs.existsSync(c.dir), false);
  c.broken.open = true;
  await c.sessions.update(c.id, { archived: false });
  assert.ok(
    c
      .notices()
      .some((t) =>
        /could not be recreated.*works directly in the project folder/.test(t),
      ),
    JSON.stringify(c.notices()),
  );
  assert.equal(c.sessions.raw(c.id)?.cwd, undefined);
  assert.equal(c.sessions.raw(c.id)?.branch, undefined);
  assert.equal(c.sessions.cwdOf(c.id), c.project.path);
  c.sessions.shutdown();
});

test("留着的清单：查不到基础分支的目录标成查不了、不拿空的基础分支去查；别的照常查，远端只拉一次", async () => {
  const calls: unknown[][] = [];
  const spaces: ChatSpaces = {
    open: async () => undefined,
    rename: async () => undefined,
    async inspect(_repo, dir, base, fetch) {
      calls.push([dir, base, fetch]);
      return { state: "dirty", branch: "b", changes: [" M a"], commits: [] };
    },
    remove: async () => true,
    // 第一个是对话已经删掉的（没人记着基础分支），第二个是归档对话留下的
    dirs: () => ["/w/p/orphan", "/w/p/kept"],
    size: async () => 7,
    defaultBase: async () => undefined,
  };
  const archived: StoredSession = {
    id: "s1",
    projectId: "p",
    agent: "codex",
    title: "t",
    createdAt: 1,
    updatedAt: 1,
    chosen: {},
    config: [],
    archivedAt: 2,
    cwd: "/w/p/kept",
    branch: "b",
    base: "develop",
  };
  const rows = await keptSpaces(spaces, [archived], { id: "p", path: "/r" });
  assert.deepEqual(rows, [
    {
      dir: "/w/p/orphan",
      state: "failed",
      changes: [],
      commits: [],
      sizeKb: 7,
    },
    {
      dir: "/w/p/kept",
      state: "dirty",
      changes: [" M a"],
      commits: [],
      branch: "b",
      session: "s1",
      title: "t",
      sizeKb: 7,
    },
  ]);
  // 拉远端的那一次落在第一个有基础分支的目录上；没有基础分支的那个一次都不查
  assert.deepEqual(calls, [
    ["/w/p/kept", "develop", undefined],
    ["/w/p/kept", "develop", false],
  ]);
});
