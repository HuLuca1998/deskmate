import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { truncateSync } from "node:fs";
import { type TestContext, test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import type { OpenRequest } from "../contract/open.ts";
import { readManifest } from "../contract/plugins/manifest.ts";
import { EventHub } from "../http/events-hub.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { WorkspaceGrants } from "../modules/workspace/grants.ts";
import { WorkspaceHub } from "../modules/workspace/hub.ts";
import { GrantRequests } from "../modules/workspace/requests.ts";
import { WorkspaceService } from "../modules/workspace/service.ts";
import { JsonFile } from "../store/json-file.ts";
import { GitReader } from "../workspace/git.ts";
import { fixture } from "../workspace/test-fixture.ts";
import type { WatchHandle } from "../workspace/watch.ts";
import { handlePluginApi, type PluginApiDeps } from "./plugin-api.ts";
import { closePluginStreams, eventStream } from "./plugin-streams.ts";

class Handle extends EventEmitter {
  closed = false;
  close() {
    this.closed = true;
  }
}
function setup(
  t: TestContext,
  permissions: { files?: "read"; git?: "read" } = {
    files: "read",
    git: "read",
  },
) {
  const f = fixture(t);
  f.init();
  f.write("a.txt", "hello\n");
  f.commit();
  const events = new EventHub();
  const state = new PluginState({}, events);
  const grants = new WorkspaceGrants(new JsonFile(undefined, "g"), events);
  const project = { id: "p", name: "Project", path: f.root, addedAt: 0 };
  const projects = {
    get(id: string) {
      if (id !== "p") throw new ApiError(ERRORS.chatProjectNotFound, { id });
      return project;
    },
    list: () => [project],
  };
  const requests = new GrantRequests(grants, events, projects.get);
  const git = new GitReader({});
  const handles: Handle[] = [];
  const hub = new WorkspaceHub({
    git,
    root: () => f.root,
    watch: () => {
      const h = new Handle();
      handles.push(h);
      return h as WatchHandle;
    },
  });
  const opened: OpenRequest[] = [];
  const workspace = new WorkspaceService({
    open: (request) => opened.push(request),
    grants,
    requests,
    hub,
    projects,
    git,
  });
  const parsed = readManifest({
    id: "sample",
    name: "Sample",
    description: "test",
    version: "1.0.0",
    engines: { deskmate: "^1.0" },
    permissions: { workspace: permissions },
  });
  assert.ok(parsed.ok);
  const manifest = parsed.manifest;
  let source = "source-a";
  const service = {
    active: () => ({ manifest, dir: f.root, commit: "a".repeat(40) }),
    sourceOf: () => source,
  } as unknown as PluginService;
  const deps: PluginApiDeps = { service, state, workspace };
  t.after(() => {
    closePluginStreams("sample");
    workspace.dispose();
    state.flush();
  });
  const call = (action: string, body?: unknown) =>
    handlePluginApi(
      new Request(
        `deskmate-plugin://sample/__api/v1/${action}`,
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
      ),
      "sample",
      deps,
    );
  const data = async (action: string, body?: unknown) =>
    (await (await call(action, body)).json()) as {
      code: number;
      data: unknown;
      params: unknown;
    };
  return {
    ...f,
    opened,
    events,
    grants,
    requests,
    workspace,
    manifest,
    deps,
    handles,
    call,
    data,
    setSource: (value: string) => {
      source = value;
    },
  };
}

test("工作区双重门禁：项目列表无路径、读文件必须授权、换来源失效、按清单请求能力", async (t) => {
  const s = setup(t);
  assert.deepEqual((await s.data("workspace.projects")).data, [
    { id: "p", name: "Project" },
  ]);
  const denied = await s.data("workspace.read?project=p&path=a.txt");
  assert.equal(denied.code, 40303);
  assert.deepEqual(denied.params, { project: "p", cap: "files" });
  assert.equal(
    (await s.data("workspace.read?project=missing&path=a.txt")).code,
    40404,
  );
  const request = s.data("workspace.request", { project: "p" });
  for (let n = 0; n < 20 && !s.requests.pending().length; n++) await pause(1);
  const pending = s.requests.pending()[0];
  assert.ok(pending);
  assert.deepEqual(pending.caps, { files: true, git: true });
  s.requests.answer(pending.requestId, true);
  assert.deepEqual((await request).data, { granted: true });
  assert.deepEqual((await s.data("workspace.read?project=p&path=a.txt")).data, {
    binary: false,
    size: 6,
    text: "hello\n",
    truncated: false,
  });
  s.setSource("source-b");
  assert.equal(
    (await s.data("workspace.read?project=p&path=a.txt")).code,
    40303,
  );
  delete s.manifest.permissions.workspace;
  assert.equal((await s.data("workspace.projects")).code, 40302);
  delete s.deps.workspace;
  assert.equal((await s.data("workspace.projects")).code, 40400);
});

test("git 能力独立检查，files 清单不能读取 git；git 清单不能读文件", async (t) => {
  const s = setup(t, { files: "read" });
  s.grants.grant("sample", "source-a", "p", { files: true, git: true });
  for (const action of [
    "repo",
    "status",
    "log",
    "refs",
    "worktrees",
    "stashes",
    "numstat",
    "diff",
  ])
    assert.equal(
      (await s.data(`git.${action}?project=p&path=a.txt`)).code,
      40302,
      action,
    );
  s.manifest.permissions.workspace = { git: "read" };
  assert.equal(
    (await s.data("workspace.read?project=p&path=a.txt")).code,
    40302,
  );
  assert.equal((await s.data("git.status?project=p")).code, 0);
  s.grants.revoke("sample");
  assert.equal((await s.data("git.status?project=p")).code, 40303);
});

test("真实仓库读接口、二进制无内容、流式内容与大小限制、参数错误", async (t) => {
  const s = setup(t);
  s.grants.grant("sample", "source-a", "p", { files: true, git: true });
  s.write("binary.png", Buffer.from([1, 0, 2]));
  s.write("a.txt", "changed\n");
  assert.deepEqual(
    (await s.data("workspace.read?project=p&path=binary.png")).data,
    { binary: true, size: 3 },
  );
  assert.deepEqual(
    (await s.data("workspace.read?project=p&path=a.txt&maxBytes=2")).data,
    { binary: false, text: "ch", size: 8, truncated: true },
  );
  const image = await s.call("workspace.content?project=p&path=binary.png");
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.deepEqual(
    Buffer.from(await image.arrayBuffer()),
    Buffer.from([1, 0, 2]),
  );
  s.write("huge.pdf", "");
  truncateSync(`${s.root}/huge.pdf`, 32 * 1024 ** 2 + 1);
  assert.equal(
    (await s.data("workspace.content?project=p&path=huge.pdf")).code,
    41300,
  );
  assert.equal(
    (await s.data("workspace.content?project=p&path=.")).code,
    42204,
  );
  const listing = (await s.data("workspace.list?project=p&dir=&limit=1"))
    .data as { entries: unknown[]; truncated: boolean };
  assert.equal(listing.entries.length, 1);
  assert.equal(listing.truncated, true);
  const stat = (
    await s.data("workspace.stat", {
      project: "p",
      paths: ["a.txt", "missing"],
    })
  ).data as { missing?: boolean }[];
  assert.equal(stat[1]?.missing, true);
  for (const action of [
    "repo",
    "status",
    "log",
    "refs",
    "worktrees",
    "stashes",
    "numstat",
    "diff",
  ])
    assert.equal(
      (await s.data(`git.${action}?project=p&path=a.txt`)).code,
      0,
      action,
    );
  // 仓库信息和工作树不带本机的绝对路径
  assert.deepEqual((await s.data("git.repo?project=p")).data, {
    subdir: false,
    linked: false,
  });
  const trees = JSON.stringify((await s.data("git.worktrees?project=p")).data);
  assert.match(trees, /"current":true/);
  assert.doesNotMatch(trees, /"path"|\//);
  const diff = (await s.data("git.diff?project=p&path=a.txt")).data as {
    patch: string;
  };
  assert.match(diff.patch, /changed/);
  const log = (await s.data("git.log?project=p&limit=1&skip=0")).data as {
    subject: string;
  }[];
  assert.equal(log[0]?.subject, "initial");
  // 插件接口 1.10：历史能点名看某个引用；一次提交改了哪些文件；提交里某个文件的改动
  const oid = (log[0] as unknown as { oid: string }).oid;
  const byRef = (await s.data(`git.log?project=p&limit=5&ref=${oid}`)).data as {
    subject: string;
  }[];
  assert.deepEqual(
    byRef.map((c) => c.subject),
    ["initial"],
  );
  const files = (await s.data(`git.commitFiles?project=p&commit=${oid}`))
    .data as { path: string; added: number | null }[];
  assert.ok(files.some((f) => f.path === "a.txt" && (f.added ?? 0) > 0));
  const inCommit = (await s.data(`git.diff?project=p&path=a.txt&commit=${oid}`))
    .data as { patch: string };
  assert.match(inCommit.patch, /^\+/m);
  assert.doesNotMatch(inCommit.patch, /changed/);
  // 提交号只收十六进制：分支名、HEAD、带横杠的都不收，变不成选项
  for (const bad of ["HEAD", "main", "--output=x", "abc", "ABCDEF1"]) {
    for (const action of [
      `git.commitFiles?commit=${encodeURIComponent(bad)}`,
      `git.diff?path=a.txt&commit=${encodeURIComponent(bad)}`,
    ])
      assert.equal((await s.data(`${action}&project=p`)).code, 40001, action);
  }
  assert.equal(
    (await s.data("git.log?project=p&ref=--all")).code,
    40001,
    "ref 不能是选项",
  );
  for (const action of [
    "workspace.list?limit=0",
    "workspace.read?maxBytes=no",
    "git.log?limit=201",
    "git.log?skip=-1",
    "git.diff?staged=1",
  ])
    assert.equal(
      (await s.data(`${action}&project=p&path=a.txt`)).code,
      40001,
      action,
    );
  assert.equal(
    (await s.data("workspace.stat", { project: "p", paths: [1] })).code,
    40001,
  );
  assert.equal(
    (await s.data("workspace.read?project=p&path=../escape")).code,
    40005,
  );
});

test("现代流 watch 去重、撤销清资源、重授权可再订、断流与停用关闭，旧流拒绝", async (t) => {
  const s = setup(t);
  s.grants.grant("sample", "source-a", "p", { files: true, git: false });
  const response = eventStream(
    "sample",
    s.manifest,
    s.deps,
    new Request("deskmate-plugin://sample/__api/v1/events?topics="),
  );
  const reader = response.body?.getReader();
  assert.ok(reader);
  let hello = "";
  while (!hello.includes('"stream"')) {
    const chunk = await reader.read();
    hello += new TextDecoder().decode(chunk.value);
  }
  const stream = /"stream":"([^"]+)"/.exec(hello)?.[1];
  assert.ok(stream);
  const watch = () => s.data("workspace.watch", { stream, project: "p" });
  assert.equal((await watch()).code, 0);
  assert.equal((await watch()).code, 0);
  for (let n = 0; n < 100 && !s.handles.length; n++) await pause(10);
  assert.equal(s.handles.length, 1);
  s.grants.revoke("sample", "p");
  assert.equal(s.handles[0]?.closed, true);
  // 撤销时给开着的页面补一条整片重取，页面重取拿到 40303 才会回到没授权的样子
  let tail = "";
  for (let n = 0; n < 20 && !tail.includes('"resyncRequired":true'); n++) {
    const chunk = await Promise.race([
      reader.read(),
      pause(200).then(() => undefined),
    ]);
    if (chunk?.value) tail += new TextDecoder().decode(chunk.value);
  }
  assert.match(
    tail,
    /workspace\.invalidated[\s\S]*"project":"p"[\s\S]*"resyncRequired":true/,
  );
  assert.equal(
    (await s.data("workspace.unwatch", { stream, project: "p" })).code,
    0,
    "撤销之后退订不报未授权",
  );
  s.grants.grant("sample", "source-a", "p", { files: true, git: false });
  await watch();
  for (let n = 0; n < 100 && s.handles.length < 2; n++) await pause(10);
  assert.equal(s.handles.length, 2);
  await reader.cancel();
  assert.equal(s.handles[1]?.closed, true);
  assert.equal((await watch()).code, 40001);
  const old = eventStream(
    "sample",
    s.manifest,
    s.deps,
    new Request("deskmate-plugin://sample/__api/v1/events"),
  );
  assert.equal(
    (await s.data("workspace.watch", { stream: "old", project: "p" })).code,
    40001,
  );
  closePluginStreams("sample");
  await old.body?.cancel();
});

test("请宿主打开：要对应能力的授权，绝对路径转成项目内的，越出项目的不收", async (t) => {
  const s = setup(t);
  const open = (target: unknown, extra: object = {}) =>
    s.data("workspace.open", { project: "p", target, ...extra });
  // 没授权：不开，也不透露文件在不在
  assert.equal(
    (await open({ kind: "file", path: "a.txt" })).code,
    ERRORS.workspaceNotGranted.code,
  );
  assert.equal(s.opened.length, 0);
  s.grants.grant("sample", "source-a", "p", { files: true, git: false });
  assert.equal((await open({ kind: "file", path: "a.txt", line: 2 })).code, 0);
  assert.equal(
    (
      await open(
        { kind: "file", path: `${s.root}/a.txt`, project: "other" },
        { session: "s1", source: "follow" },
      )
    ).code,
    0,
  );
  assert.deepEqual(s.opened, [
    {
      target: { kind: "file", project: "p", path: "a.txt", line: 2 },
      source: "agent",
    },
    {
      target: { kind: "file", project: "p", path: "a.txt" },
      source: "follow",
      session: "s1",
    },
  ]);
  // 只给了读文件：git 类的目标不开
  assert.equal(
    (await open({ kind: "commit", oid: "abcdef1" })).code,
    ERRORS.workspaceNotGranted.code,
  );
  for (const path of ["../x", "/etc/passwd", ""])
    assert.equal(
      (await open({ kind: "file", path })).code,
      ERRORS.invalid.code,
      path,
    );
  for (const bad of [null, "file", [1]])
    assert.equal((await open(bad)).code, ERRORS.invalid.code);
  assert.equal(
    (await open({ kind: "file", path: "a.txt" }, { session: "s".repeat(129) }))
      .code,
    ERRORS.invalid.code,
  );
  assert.equal(s.opened.length, 2);
});

// 放在最后：它把这个插件的令牌桶用光
test("工作区的 POST 和别的改动一样限频：连发超过突发上限就被拒", async (t) => {
  const s = setup(t);
  s.grants.grant("sample", "source-a", "p", { files: true, git: true });
  const codes: number[] = [];
  for (let i = 0; i < 70; i++)
    codes.push(
      (await s.data("workspace.stat", { project: "p", paths: ["a.txt"] })).code,
    );
  assert.equal(codes[0], 0);
  assert.ok(codes.includes(42901), "超过突发上限后应被限频");
});

test("同样的 git 查询同时来几次只跑一次；跑完再来是新的一次", async (t) => {
  const s = setup(t);
  s.grants.grant("sample", "source-a", "p", { files: true, git: true });
  let runs = 0;
  const status = GitReader.prototype.status;
  t.mock.method(
    GitReader.prototype,
    "status",
    function (this: GitReader, ...a: Parameters<typeof status>) {
      runs++;
      return status.apply(this, a);
    },
  );
  const all = await Promise.all(
    [1, 2, 3].map(() => s.data("git.status?project=p")),
  );
  assert.deepEqual(
    all.map((r) => r.code),
    [0, 0, 0],
  );
  assert.equal(runs, 1);
  assert.equal((await s.data("git.status?project=p")).code, 0);
  assert.equal(runs, 2);
});

test("撤销授权当场生效：正在跑的 git 查询被中止、回「没授权」；别的插件、别的项目的不受影响；重新授权后是新的信号", async (t) => {
  const s = setup(t);
  s.grants.grant("sample", "source-a", "p", { files: true, git: true });
  // 一个不会自己结束的 status：只有它带着的信号响了才结束
  t.mock.method(GitReader.prototype, "status", function (this: GitReader) {
    const signal = (this as unknown as { options: { signal?: AbortSignal } })
      .options.signal;
    return new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
  });
  const other = s.workspace.revoked("other", "p");
  const elsewhere = s.workspace.revoked("sample", "q");
  const pending = s.data("git.status?project=p");
  await pause(30);
  s.grants.revoke("sample", "p");
  assert.equal((await pending).code, ERRORS.workspaceNotGranted.code);
  assert.equal(other.aborted, false);
  assert.equal(elsewhere.aborted, false);
  assert.equal(s.workspace.revoked("sample", "p").aborted, false);
  // 整个插件的授权都撤掉：它在每个项目上的都中止
  s.grants.revoke("sample");
  assert.equal(elsewhere.aborted, true);
  assert.equal(other.aborted, false);
});
