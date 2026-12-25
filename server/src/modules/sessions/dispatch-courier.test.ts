import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { helperSpaces } from "../../worktree/helper-worktree.ts";
import { tick, tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";

/** 派遣里几处「时机不凑巧」：并行启动、没建成、等待中途这一轮结束、上级忙着时被归档 */

test("并行发好几个启动：正在起的也占名额，不会一起冲过同时在干的上限", async () => {
  const t = await tree({ maxActive: 2 });
  const got = await Promise.all(
    ["a", "b", "c", "d"].map((n) =>
      t.call(t.lead, "start", { role: "worker", task: `TASK:hold ${n}` }),
    ),
  );
  assert.equal(
    got.filter((r) => typeof r.id === "string").length,
    2,
    JSON.stringify(got),
  );
  assert.equal(
    got.filter((r) => /Too many helpers/.test(String(r.error))).length,
    2,
  );
  t.sessions.shutdown();
});

test("下级没建成（那家 agent 没装）：回一句 agent 看得懂的话，刚开的独立工作区和分支收掉", async () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "space-")),
  );
  const t = await tree({ spaces: helperSpaces(root) });
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: t.project.path, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  fs.writeFileSync(path.join(t.project.path, "a.txt"), "a\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  // 假环境里 agy 没装
  t.roles.save(
    { code: "ghost", name: "Ghost", agent: "agy", intro: "x" },
    "owner",
  );
  const r = await t.call(t.lead, "start", {
    role: "ghost",
    task: "TASK:echo x",
    workspace: "own",
  });
  assert.match(String(r.error), /not installed/);
  await until(() => (fs.readdirSync(root).length === 0 ? true : undefined));
  // 分支也没留下（目录删掉之后才删分支，等一下）
  await until(() =>
    git("branch", "--list", "deskmate/*") === "" ? true : undefined,
  );
  // 名额也还回去了
  const ok = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:echo y",
  });
  assert.equal(typeof ok.id, "string");
  t.sessions.shutdown();
});

test("下级没建成、收刚开的工作区那一步又抛了错（上级在这中间没了）：名额照样还回去", async () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "space-")),
  );
  const t = await tree({ spaces: helperSpaces(root), maxActive: 1 });
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: t.project.path, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  fs.writeFileSync(path.join(t.project.path, "a.txt"), "a\n");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  t.roles.save(
    { code: "ghost", name: "Ghost", agent: "agy", intro: "x" },
    "owner",
  );
  // 建下级的那一步开始之后，查「上级在哪干活」就抛错——等于上级在这中间被删了
  const cwdOf = t.sessions.cwdOf.bind(t.sessions);
  const create = t.sessions.create.bind(t.sessions);
  let gone = false;
  t.sessions.cwdOf = (id: string) => {
    if (gone) throw new Error("lead is gone");
    return cwdOf(id);
  };
  t.sessions.create = (...args: Parameters<typeof create>) => {
    gone = true;
    return create(...args);
  };
  const r = await t.call(t.lead, "start", {
    role: "ghost",
    task: "TASK:echo x",
    workspace: "own",
  });
  assert.match(String(r.error), /not installed/);
  t.sessions.cwdOf = cwdOf;
  t.sessions.create = create;
  // 上限是 1：名额要是没还，这一个会被「太多下级在干活」拒掉
  const ok = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:echo y",
  });
  assert.equal(typeof ok.id, "string", JSON.stringify(ok));
  t.sessions.shutdown();
});

test("上级挂在等待里时这一轮被停了：那个等待空着结掉，之后下级交活的通知不被它吃掉，上级照常被叫醒", async () => {
  const t = await tree();
  const child = await t.start(t.lead, "TASK:hold c");
  await t.holding("c");
  t.sessions.send(t.lead, "TASK:hold L");
  await t.holding("L");
  const waiting = t.call(t.lead, "wait", { timeout_s: 40 });
  await t.sessions.cancel(t.lead);
  const settled = await Promise.race([
    waiting,
    tick(1500).then(() => "still waiting"),
  ]);
  assert.deepEqual(
    (settled as { events?: unknown[] }).events,
    [],
    JSON.stringify(settled),
  );
  t.agents.release("c");
  await until(() =>
    t.told(t.lead).some((e) => e.type === "notice" && e.text.includes(child))
      ? true
      : undefined,
  );
  t.sessions.shutdown();
});

test("上级忙着时下级交了活，这时主人把上级归档：它不会被没投的通知叫回来、自己取消归档再跑一轮", async () => {
  const t = await tree();
  t.sessions.send(t.lead, "TASK:hold L");
  await t.holding("L");
  const child = await t.start(t.lead, "TASK:echo x");
  await until(() => (t.sessions.raw(child)?.job === "done" ? true : undefined));
  assert.ok(t.boxed(t.lead).length > 0, "通知先留在盘上等它这一轮结束");
  await t.sessions.update(t.lead, { archived: true });
  await tick(300);
  assert.notEqual(t.sessions.raw(t.lead)?.archivedAt, undefined, "还归档着");
  assert.equal(t.sessions.busy(t.lead), false, "没有自己再跑一轮");
  t.sessions.shutdown();
});
