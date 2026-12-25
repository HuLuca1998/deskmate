import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  addHelperWorktree,
  dropHelperWorktree,
  helperSpaces,
} from "../../worktree/helper-worktree.ts";
import { tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";

/** 下级的独立工作区（adr-026 §3.3、§3.10）：真的 git 仓库，开和收 */

type Events = { events: Record<string, unknown>[] };

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repoAt(dir: string): string {
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.test");
  git(dir, "config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  return dir;
}
const tmp = () =>
  fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "space-")));

test("开工作区：从现在的 HEAD 开一个新分支；不是仓库、没有提交的开不出来", async () => {
  const repo = repoAt(tmp());
  const dir = path.join(tmp(), "w1");
  assert.equal(await addHelperWorktree(repo, dir, "deskmate/w1"), true);
  assert.equal(fs.readFileSync(path.join(dir, "a.txt"), "utf8"), "a\n");
  assert.equal(git(dir, "branch", "--show-current"), "deskmate/w1");
  assert.equal(
    await addHelperWorktree(tmp(), path.join(tmp(), "w"), "x"),
    false,
  );
  const empty = tmp();
  git(empty, "init", "-q");
  assert.equal(
    await addHelperWorktree(empty, path.join(tmp(), "w"), "x"),
    false,
  );
});

test("收工作区：干净又没有新提交才清掉（目录和分支）；有没提交的改动、有没合回去的提交都留着；合回去了就能清", async () => {
  const repo = repoAt(tmp());
  const open = async (name: string) => {
    const dir = path.join(tmp(), name);
    assert.equal(await addHelperWorktree(repo, dir, `deskmate/${name}`), true);
    return dir;
  };
  const clean = await open("clean");
  assert.equal(
    await dropHelperWorktree(repo, clean, "deskmate/clean"),
    "removed",
  );
  assert.equal(fs.existsSync(clean), false);
  assert.doesNotMatch(git(repo, "branch", "--list"), /deskmate\/clean/);

  const dirty = await open("dirty");
  fs.writeFileSync(path.join(dirty, "new.txt"), "x");
  assert.equal(
    await dropHelperWorktree(repo, dirty, "deskmate/dirty"),
    "dirty",
  );
  assert.equal(fs.existsSync(path.join(dirty, "new.txt")), true);

  const ahead = await open("ahead");
  fs.writeFileSync(path.join(ahead, "b.txt"), "b");
  git(ahead, "add", "-A");
  git(ahead, "commit", "-q", "-m", "work");
  assert.equal(
    await dropHelperWorktree(repo, ahead, "deskmate/ahead"),
    "unmerged",
  );
  assert.equal(fs.existsSync(ahead), true);
  git(repo, "merge", "-q", "deskmate/ahead");
  assert.equal(
    await dropHelperWorktree(repo, ahead, "deskmate/ahead"),
    "removed",
  );
  assert.equal(fs.existsSync(path.join(repo, "b.txt")), true);

  assert.equal(
    await dropHelperWorktree(repo, path.join(tmp(), "nope"), "x"),
    "gone",
  );
});

test("派活要独立工作区：下级在自己的工作区里起、任务书里写明分支，交活时告诉上级在哪；归档时没东西就清掉、有东西留着并记在它的对话里", async () => {
  const root = tmp();
  const t = await tree({ spaces: helperSpaces(root) });
  repoAt(t.project.path);
  const first = t.call(t.lead, "wait", { timeout_s: 5 });
  const started = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:echo one",
    workspace: "own",
  });
  const ws = started.workspace as { dir: string; branch: string };
  assert.ok(ws.dir.startsWith(path.join(root, "worker-")));
  assert.match(ws.branch, /^deskmate\/worker-[0-9a-f]{8}$/);
  const one = String(started.id);
  assert.equal(t.sessions.cwdOf(one), ws.dir);
  await until(() => (t.agents.seen.cwds.includes(ws.dir) ? true : undefined));
  assert.ok(
    t.agents.seen.prompts.some(
      (p) =>
        p.includes("TASK:echo one") && p.includes(`branch \`${ws.branch}\``),
    ),
  );
  assert.deepEqual(((await first) as Events).events[0]?.workspace, ws);
  // 第二个：留下没提交的改动
  const second = t.call(t.lead, "wait", { timeout_s: 5 });
  const kept = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:echo two",
    workspace: "own",
  });
  await second;
  const keptDir = (kept.workspace as { dir: string }).dir;
  fs.writeFileSync(path.join(keptDir, "wip.txt"), "x");
  // 不要独立工作区的照旧在项目目录里
  const third = t.call(t.lead, "wait", { timeout_s: 5 });
  const shared = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:echo 3",
  });
  await third;
  assert.equal(shared.workspace, undefined);
  assert.equal(t.sessions.cwdOf(String(shared.id)), t.project.path);

  for (const id of [one, String(kept.id)])
    await t.sessions.update(id, { archived: true });
  const noteOf = (id: string) =>
    until(
      () =>
        t.sessions
          .get(id)
          .events.flatMap((e) =>
            e.type === "notice" && /was archived/.test(e.text) ? [e.text] : [],
          )[0],
    );
  assert.match(await noteOf(one), /nothing left in it and was removed\.$/);
  assert.equal(fs.existsSync(ws.dir), false);
  const why = await noteOf(String(kept.id));
  assert.match(why, /kept because it has uncommitted changes/);
  assert.ok(why.includes(keptDir));
  assert.equal(fs.existsSync(path.join(keptDir, "wip.txt")), true);
  // 工作区清掉之后这个对话回到项目目录
  assert.equal(t.sessions.cwdOf(one), t.project.path);
  t.sessions.shutdown();
});

test("项目不是 git 仓库、没配工作区：要独立工作区的派不出去，回一句说明，不悄悄改成共用", async () => {
  for (const spaces of [helperSpaces(tmp()), undefined]) {
    const t = await tree(spaces ? { spaces } : {});
    const r = await t.call(t.lead, "start", {
      role: "worker",
      task: "TASK:echo x",
      workspace: "own",
    });
    assert.match(String(r.error), /Could not create a separate workspace/);
    assert.equal(t.sessions.all().length, 1);
    t.sessions.shutdown();
  }
});

test("上级在自己的工作区里干活：默认「共用」的下级跟着在那里，不落到项目的主检出；归档下级不收这个目录", async () => {
  const t = await tree({ spaces: helperSpaces(tmp()) });
  // 给主对话一个自己的工作区
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lead-space-"));
  const lead = (
    await t.sessions.create(t.project.id, "codex", {
      cwd: dir,
      branch: "deskmate/lead",
    })
  ).id;
  assert.equal(t.sessions.cwdOf(lead), dir);
  const waiting = t.call(lead, "wait", { timeout_s: 5 });
  const shared = await t.call(lead, "start", {
    role: "worker",
    task: "TASK:echo shared",
  });
  await waiting;
  const child = String(shared.id);
  assert.equal(t.sessions.cwdOf(child), dir, "下级在上级的工作区里");
  assert.equal(t.sessions.raw(child)?.branch, undefined, "这个目录不是它的");
  await t.sessions.update(child, { archived: true });
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(fs.existsSync(dir), "归档下级不动上级的工作区");
  t.sessions.shutdown();
});

test("下级自己的工作区没了又被叫回来：改跟上级干活的目录并告诉它，不悄悄落到别处", async () => {
  const root = tmp();
  const t = await tree({ spaces: helperSpaces(root) });
  repoAt(t.project.path);
  const waiting = t.call(t.lead, "wait", { timeout_s: 5 });
  const started = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:echo one",
    workspace: "own",
  });
  await waiting;
  const child = String(started.id);
  const own = (started.workspace as { dir: string }).dir;
  // 进程关掉、目录被清掉（归档时清的、主人手动删的）
  t.agents.killAll();
  await until(() =>
    t.sessions.list().find((s) => s.id === child)?.status === "idle"
      ? true
      : undefined,
  );
  fs.rmSync(own, { recursive: true, force: true });
  const again = t.call(t.lead, "wait", { timeout_s: 5 });
  await t.call(t.lead, "send", { id: child, message: "TASK:echo two" });
  await again;
  assert.equal(t.sessions.raw(child)?.cwd, t.sessions.cwdOf(t.lead));
  assert.equal(t.sessions.raw(child)?.branch, undefined, "那个分支不再算它的");
  const notes = t.sessions
    .get(child)
    .events.flatMap((e) => (e.type === "notice" ? [e.text] : []));
  assert.ok(
    notes.some((n) => n.includes("no longer exists") && n.includes(own)),
    JSON.stringify(notes),
  );
  t.sessions.shutdown();
});
