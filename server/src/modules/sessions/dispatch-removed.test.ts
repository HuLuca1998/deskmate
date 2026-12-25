import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { helperSpaces } from "../../worktree/helper-worktree.ts";
import { tree } from "./dispatch-harness.test.ts";
import { until } from "./harness.test.ts";
import { descendants } from "./session-tree.ts";

/** 主人删掉带着下级的对话、移除它所在的项目：下级不接着跑，记着的东西和干净的工作区一起收 */

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repoAt(dir: string): void {
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "t@example.test");
  git(dir, "config", "user.name", "t");
  fs.writeFileSync(path.join(dir, "a.txt"), "a\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
}

test("descendants：名下的全部下级，最深的在前；别人的不算", () => {
  const s = (id: string, parent?: string) =>
    ({ id, ...(parent ? { parent } : {}) }) as never;
  const all = [
    s("lead"),
    s("a", "lead"),
    s("a1", "a"),
    s("b", "lead"),
    s("other"),
    s("x", "other"),
  ];
  assert.deepEqual(
    descendants(all, "lead").map((x: { id: string }) => x.id),
    ["a1", "a", "b"],
  );
  assert.deepEqual(descendants(all, "a1"), []);
});

test("删带着下级的主对话：在干活的下级被停、调用记录结掉，下级一起删；干净的工作区清掉，有没提交改动的留在磁盘上", async () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "space-")),
  );
  const t = await tree({ spaces: helperSpaces(root) });
  repoAt(t.project.path);
  const removed: string[] = [];
  t.sessions.onRemoved = (id) => removed.push(id);
  // 一个还在干活的（工作区是干净的）
  const busy = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:hold on",
    workspace: "own",
  });
  await t.holding("on");
  // 一个交了活、工作区里留着没提交的改动
  const waited = t.call(t.lead, "wait", { timeout_s: 5 });
  const done = await t.call(t.lead, "start", {
    role: "worker",
    task: "TASK:echo two",
    workspace: "own",
  });
  await waited;
  const busyDir = (busy.workspace as { dir: string }).dir;
  const keptDir = (done.workspace as { dir: string }).dir;
  fs.writeFileSync(path.join(keptDir, "wip.txt"), "x");

  t.sessions.delete(t.lead);
  for (const id of [t.lead, String(busy.id), String(done.id)])
    assert.equal(t.sessions.raw(id), undefined, "主对话和下级都删了");
  assert.deepEqual(
    [...removed].sort(),
    [t.lead, String(busy.id), String(done.id)].sort(),
  );
  const call = t.roles.call(String(busy.id));
  assert.equal(call?.result, "stopped", "在干活的那个记成被停");
  await until(() => (fs.existsSync(busyDir) ? undefined : true));
  assert.equal(
    fs.existsSync(path.join(keptDir, "wip.txt")),
    true,
    "没提交的改动不丢",
  );
  t.sessions.shutdown();
});

test("移除项目：项目里的主对话和它们的下级都删，在干活的下级被停", async () => {
  const t = await tree();
  const id = await t.start(t.lead, "TASK:hold p");
  await t.holding("p");
  t.projects.delete(t.project.id);
  assert.equal(t.sessions.raw(t.lead), undefined);
  assert.equal(t.sessions.raw(id), undefined);
  assert.equal(t.roles.call(id)?.result, "stopped");
  t.sessions.shutdown();
});
