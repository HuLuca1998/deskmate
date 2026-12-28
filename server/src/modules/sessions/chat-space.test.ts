import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { slugOf } from "./chat-space.ts";
import { setup, until } from "./harness.test.ts";
import type { ChatSpaces } from "./service-core.ts";

/**
 * 主对话自己的工作区接到会话上（adr-031 §4，product.md 第 147 条）：默认开、在起进程之前开好、
 * agent 的工作目录就是它；主人关了开关、项目不是仓库、开不出来都退回项目目录。
 * 怎么开 git 由 chat-worktree.test.ts 测，这里用记账的假实现。
 */

function spaces(result: "ok" | "not-repo" | "fail" | "throw") {
  const calls: { repo: string; key: string; base?: string }[] = [];
  const renames: string[][] = [];
  const s: ChatSpaces = {
    async open(repo, key, base) {
      calls.push({ repo, key, ...(base ? { base } : {}) });
      // 真 git 要等（拉远端、开 worktree）：进程要是先起了，工作目录就落在项目目录里
      await new Promise((r) => setTimeout(r, 40));
      if (result === "not-repo") return "not-repo";
      if (result === "fail") return undefined;
      // 真的那一层开不出来是抛错，原因在 message 里（worktree/chat-worktree.ts）
      if (result === "throw")
        throw new Error("git: fatal: 'deskmate/x' is already used by worktree");
      const dir = path.join(repo, ".spaces", key);
      fs.mkdirSync(dir, { recursive: true });
      return {
        dir,
        branch: `deskmate/${key.split("/").pop()}`,
        base: base ?? "main",
      };
    },
    async rename(dir, from, to) {
      renames.push([dir, from, to]);
      return to;
    },
    inspect: async () => ({ state: "clean", changes: [], commits: [] }),
    remove: async () => true,
    dirs: () => [],
    size: async () => undefined,
    defaultBase: async () => "main",
  };
  return { s, calls, renames };
}

async function chat(
  result: "ok" | "not-repo" | "fail" | "throw",
  wish?: { worktree?: boolean; base?: string },
  projectBase?: string,
) {
  const sp = spaces(result);
  const ctx = setup(
    undefined,
    { resume: true },
    60_000,
    undefined,
    undefined,
    undefined,
    {
      chatSpaces: sp.s,
    },
  );
  const project = await ctx.projects.add();
  assert.ok(project);
  if (projectBase) ctx.projects.setBase(project.id, projectBase);
  const meta = await ctx.sessions.create(project.id, "codex", undefined, wish);
  await until(() =>
    ctx.sessions.list()[0]?.status === "ready" ? true : undefined,
  );
  return { ...ctx, ...sp, id: meta.id, project };
}

test("默认开：起进程前就开好，agent 的工作目录是工作区；基础分支跟项目的", async () => {
  const c = await chat("ok", undefined, "develop");
  const s = c.sessions.raw(c.id);
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0]?.base, "develop");
  assert.equal(c.calls[0]?.key, `${c.project.id}/chat-${c.id.slice(0, 8)}`);
  assert.ok(s?.cwd?.includes(".spaces"));
  assert.equal(s?.base, "develop");
  assert.deepEqual(c.agents.seen.cwds, [s?.cwd]);
  c.sessions.shutdown();
});

test("新对话下拉临时换的基础分支盖过项目的；关了开关就不开", async () => {
  const c = await chat("ok", { base: "release/2" }, "develop");
  assert.equal(c.calls[0]?.base, "release/2");
  c.sessions.shutdown();
  const off = await chat("ok", { worktree: false });
  assert.equal(off.calls.length, 0);
  assert.equal(off.sessions.raw(off.id)?.cwd, undefined);
  assert.deepEqual(off.agents.seen.cwds, [off.work]);
  off.sessions.shutdown();
});

test("项目不是仓库：照旧在项目目录，不说什么；开不出来：在项目目录干，对话里说一声", async () => {
  const plain = await chat("not-repo");
  assert.equal(plain.sessions.raw(plain.id)?.cwd, undefined);
  assert.equal(
    plain.sessions.get(plain.id).events.some((e) => e.type === "notice"),
    false,
  );
  plain.sessions.shutdown();
  const bad = await chat("fail");
  assert.equal(bad.sessions.raw(bad.id)?.cwd, undefined);
  assert.deepEqual(bad.agents.seen.cwds, [bad.work]);
  assert.ok(
    bad.sessions
      .get(bad.id)
      .events.some((e) => e.type === "notice" && /worktree/.test(e.text)),
  );
  bad.sessions.shutdown();
});

test("开不出来的说明：带上那一层给的原因（git 的报错），不再固定说「看项目的基础分支」；没给原因就不编", async () => {
  const notice = (c: Awaited<ReturnType<typeof chat>>) =>
    c.sessions
      .get(c.id)
      .events.flatMap((e) => (e.type === "notice" ? [e.text] : []))
      .find((t) => /could not create a separate git worktree/.test(t));
  const why = await chat("throw");
  assert.equal(
    notice(why),
    "Deskmate: could not create a separate git worktree for this conversation (git: fatal: 'deskmate/x' is already used by worktree); working directly in the project folder instead.",
  );
  assert.equal(why.sessions.raw(why.id)?.cwd, undefined);
  why.sessions.shutdown();
  const bare = await chat("fail");
  assert.equal(
    notice(bare),
    "Deskmate: could not create a separate git worktree for this conversation; working directly in the project folder instead.",
  );
  bare.sessions.shutdown();
});

test("第一条消息以后分支换成看得懂的名字，第二条不再换", async () => {
  const c = await chat("ok");
  c.sessions.send(c.id, "Fix the login redirect bug");
  await until(() => (c.renames.length === 1 ? true : undefined));
  const want = `deskmate/fix-the-login-redirect-bug-${c.id.slice(0, 4)}`;
  assert.equal(c.renames[0]?.[2], want);
  await until(() => (c.sessions.raw(c.id)?.branch === want ? true : undefined));
  await until(() =>
    c.sessions.list()[0]?.status === "ready" ? true : undefined,
  );
  c.sessions.send(c.id, "and another thing");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(c.renames.length, 1);
  c.sessions.shutdown();
});

test("短名：取消息里的英文词；凑不出（中文、太短）就不换", () => {
  assert.equal(
    slugOf("Fix the login redirect bug now please"),
    "fix-the-login-redirect-bug",
  );
  assert.equal(slugOf("把登录跳转修一下"), undefined);
  assert.equal(slugOf("a b"), undefined);
  assert.equal(slugOf("修 API 的 rate limit"), "api-rate-limit");
});

test("项目的基础分支：手动选、回到跟远端；名字不对报错", async () => {
  const c = await chat("not-repo");
  assert.equal(c.projects.setBase(c.project.id, "develop").base, "develop");
  assert.equal(c.projects.setBase(c.project.id, null).base, undefined);
  assert.throws(() => c.projects.setBase(c.project.id, "-x"));
  // 测试装配没接 git：当不是仓库
  assert.deepEqual(await c.projects.branches(c.project.id), {
    repo: false,
    branches: [],
  });
  c.sessions.shutdown();
});

test("项目关了「新对话开工作区」：不开；这一次明说要开的照开；再打开回到不存", async () => {
  const c = await chat("ok");
  assert.equal(c.projects.setWorktree(c.project.id, false).worktree, false);
  const off = await c.sessions.create(c.project.id, "codex");
  assert.equal(c.sessions.raw(off.id)?.cwd, undefined);
  const on = await c.sessions.create(c.project.id, "codex", undefined, {
    worktree: true,
  });
  assert.ok(c.sessions.raw(on.id)?.cwd);
  assert.equal(c.calls.length, 2);
  assert.equal(c.projects.setWorktree(c.project.id, true).worktree, undefined);
  c.sessions.shutdown();
});

test("项目后来关了「新对话开工作区」：已经有工作区的老对话照样重开它自己的，不被当成开不出来、不抹掉记着的", async () => {
  const c = await chat("ok");
  const before = c.sessions.raw(c.id);
  assert.ok(before?.cwd && before.branch, "这个对话有自己的工作区");
  // 说过一句话、进程闲着被收掉之后，工作区目录被清掉了；这期间主人把项目的开关关了
  c.sessions.send(c.id, "hello");
  await until(() =>
    c.sessions.get(c.id).events.some((e) => e.type === "turnEnd"),
  );
  c.agents.killAll();
  await until(() => c.sessions.list()[0]?.status === "idle");
  fs.rmSync(before.cwd, { recursive: true, force: true });
  c.projects.setWorktree(c.project.id, false);
  c.sessions.send(c.id, "again");
  await until(
    () =>
      c.sessions.get(c.id).events.filter((e) => e.type === "turnEnd").length ===
      2,
  );
  const after = c.sessions.raw(c.id);
  assert.equal(after?.cwd, before.cwd, "记着的工作区还在");
  assert.equal(after?.branch, before.branch);
  assert.ok(fs.existsSync(before.cwd), "重开出来了");
  assert.equal(c.calls.length, 2, "又开了一次");
  assert.ok(
    !c.sessions
      .get(c.id)
      .events.some((e) => e.type === "notice" && /could not/.test(e.text)),
    "没有说开不出来",
  );
  c.sessions.shutdown();
});
