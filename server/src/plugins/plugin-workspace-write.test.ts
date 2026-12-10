import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { fixture } from "../workspace/test-fixture.ts";
import { setup } from "./plugin-workspace-fixture.ts";

/** 插件接口上的 Git 写操作（docs/adr-025-Git写操作第一批.md）：授权、确认框、主人答复。git 本身的行为在 workspace/git-write.test.ts */

/** 给夹具的仓库接一个本机裸仓库当远端，main 跟踪它；并在清单里声明 gitWrite */
function withRemote(t: TestContext, s: ReturnType<typeof setup>) {
  const remote = fixture(t);
  remote.git("init", "-q", "--bare", "-b", "main");
  s.git("remote", "add", "origin", remote.root);
  s.git("push", "-q", "-u", "origin", "main");
  s.manifest.permissions.workspace = {
    files: "read",
    git: "read",
    gitWrite: true,
  };
  s.grants.grant("sample", "source-a", "p", { files: true, git: true });
  const head = (f: { git(...args: string[]): Buffer }, ref = "HEAD") =>
    f.git("rev-parse", ref).toString().trim();
  return { remote, head };
}
/** 等到条件成立（宿主在等主人答复时，另一头要等卡片出现） */
async function until(ready: () => boolean) {
  for (let n = 0; n < 400 && !ready(); n++) await pause(5);
  assert.ok(ready(), "等的东西没出现");
}

test("Git 写：清单没声明不给；第一次用到问一次「Git 写」，主人不给就不做，给了读的授权还在", async (t) => {
  const s = setup(t);
  const { remote } = withRemote(t, s);
  s.manifest.permissions.workspace = { files: "read", git: "read" };
  assert.equal(
    (await s.data("git.update", { project: "p", branch: "main" })).code,
    40302,
  );
  s.manifest.permissions.workspace = {
    files: "read",
    git: "read",
    gitWrite: true,
  };
  // GET 不收：写操作只走 POST
  assert.equal((await s.data("git.update?project=p&branch=main")).code, 40500);
  const first = s.data("git.update", { project: "p", branch: "main" });
  await until(() => s.requests.pending().length === 1);
  const card = s.requests.pending()[0];
  assert.deepEqual(card?.caps, { files: false, git: false, gitWrite: true });
  s.requests.answer(card?.requestId ?? "", false);
  const denied = await first;
  assert.equal(denied.code, 40303);
  assert.deepEqual(denied.params, { project: "p", cap: "gitWrite" });
  assert.equal(s.grants.allowed("sample", "source-a", "p", "gitWrite"), false);
  assert.equal(remote.git("rev-parse", "main").toString().trim().length, 40);
});

test("Git 写：更新直接做；推送先出确认框，主人点了才推，取消就不推", async (t) => {
  const s = setup(t);
  const { remote, head } = withRemote(t, s);
  s.grants.grant("sample", "source-a", "p", {
    files: false,
    git: false,
    gitWrite: true,
  });
  // 合并授权：单给「Git 写」不会把先前的读冲掉
  assert.equal(s.grants.allowed("sample", "source-a", "p", "git"), true);
  assert.deepEqual(
    (await s.data("git.update", { project: "p", branch: "main" })).data,
    {
      status: "upToDate",
    },
  );
  assert.equal(
    (await s.data("git.update", { project: "p", branch: "--all" })).code,
    40001,
  );
  // 没东西可推：不出确认框
  assert.deepEqual(
    (await s.data("git.push", { project: "p", branch: "main" })).data,
    {
      status: "upToDate",
    },
  );
  assert.equal(s.workspace.pushes.pending().length, 0);

  s.write("b.txt", "b\n");
  s.commit("second");
  const seen: string[] = [];
  const off = s.events.subscribe((e) => {
    if (e.type.startsWith("workspace.push")) seen.push(e.type);
  });
  const cancelled = s.data("git.push", { project: "p", branch: "main" });
  await until(() => s.workspace.pushes.pending().length === 1);
  const box = s.workspace.pushes.pending()[0];
  assert.equal(box?.plugin, "sample");
  assert.deepEqual(box?.project, { id: "p", name: "Project" });
  assert.deepEqual(
    box?.ahead.map((c) => c.subject),
    ["second"],
  );
  assert.deepEqual(
    box?.files.map((f) => f.path),
    ["b.txt"],
  );
  assert.equal(box?.localOid, head(s));
  s.workspace.pushes.answer(box?.requestId ?? "", "cancel");
  assert.deepEqual((await cancelled).data, { status: "cancelled" });
  assert.equal(head(remote, "main") === head(s), false);

  const pushed = s.data("git.push", { project: "p", branch: "main" });
  await until(() => s.workspace.pushes.pending().length === 1);
  s.workspace.pushes.answer(
    s.workspace.pushes.pending()[0]?.requestId ?? "",
    "push",
  );
  assert.deepEqual((await pushed).data, { status: "pushed" });
  assert.equal(head(remote, "main"), head(s));
  off();
  assert.deepEqual(seen, [
    "workspace.pushRequested",
    "workspace.pushClosed",
    "workspace.pushRequested",
    "workspace.pushClosed",
  ]);
});

test("Git 写：确认框开着时撤销授权，框当取消关掉；插件点名不了强推", async (t) => {
  const s = setup(t);
  const { remote, head } = withRemote(t, s);
  s.grants.grant("sample", "source-a", "p", {
    files: false,
    git: false,
    gitWrite: true,
  });
  s.write("b.txt", "b\n");
  s.commit("second");
  // 插件在请求里塞 force、action 都没用：强推只能是主人在框里选的
  const asked = s.data("git.push", {
    project: "p",
    branch: "main",
    force: true,
    action: "force",
  });
  await until(() => s.workspace.pushes.pending().length === 1);
  s.grants.revoke("sample", "p");
  assert.deepEqual((await asked).data, { status: "cancelled" });
  assert.equal(s.workspace.pushes.pending().length, 0);
  assert.equal(head(remote, "main") === head(s), false);
});
