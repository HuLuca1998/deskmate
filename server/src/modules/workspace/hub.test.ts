import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { setTimeout as pause } from "node:timers/promises";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { GitReader } from "../../workspace/git.ts";
import { GitWriter } from "../../workspace/git-write.ts";
import { fixture } from "../../workspace/test-fixture.ts";
import type { Notice, WatchHandle } from "../../workspace/watch.ts";
import { WorkspaceGrants } from "./grants.ts";
import { WorkspaceHub } from "./hub.ts";
import { PushRequests } from "./pushes.ts";
import { GrantRequests } from "./requests.ts";
import { WorkspaceService } from "./service.ts";

class Handle extends EventEmitter {
  closed = false;
  close() {
    this.closed = true;
  }
}

test("监听零订阅零 git、并发共享、最后退订关闭流、撤销只关对应插件和项目", async (t) => {
  const f = fixture(t);
  f.init();
  f.write("a", "one");
  f.commit();
  const handles: Handle[] = [];
  const reader = new GitReader({});
  const repo = t.mock.method(reader, "repo");
  const hub = new WorkspaceHub({
    git: reader,
    root: () => f.root,
    watch: () => {
      const h = new Handle();
      handles.push(h);
      return h as WatchHandle;
    },
  });
  const events = new EventHub();
  const grants = new WorkspaceGrants(new JsonFile(undefined, "g"), events);
  const project = (id: string) => ({ id, name: id, path: f.root, addedAt: 0 });
  const requests = new GrantRequests(grants, events, project);
  const service = new WorkspaceService({
    grants,
    requests,
    hub,
    git: reader,
    projects: { get: project, list: () => [project("p")] },
    writer: new GitWriter({}),
    pushes: new PushRequests(events),
  });
  t.after(() => service.dispose());
  const opened = async (count: number) => {
    for (let n = 0; n < 100 && handles.length < count; n++) await pause(10);
    assert.equal(handles.length, count);
  };
  assert.equal(repo.mock.callCount(), 0);
  assert.equal(handles.length, 0);
  const notices: Notice[] = [];
  const off = hub.subscribe("p", "sample", (n) => notices.push(n));
  const off2 = hub.subscribe("p", "other", () => {});
  await opened(1);
  assert.equal(repo.mock.callCount(), 1);
  handles[0]?.emit("change", "change", "a");
  await pause(130);
  assert.deepEqual(notices[0]?.invalidatedFiles, ["a"]);
  off();
  off();
  assert.equal(handles[0]?.closed, false);
  off2();
  assert.equal(handles[0]?.closed, true);
  hub.subscribe("p", "sample", () => {});
  await opened(2);
  hub.subscribe("q", "sample", () => {});
  await opened(3);
  grants.grant("sample", "s", "p", { files: true, git: false });
  grants.grant("sample", "s", "q", { files: true, git: false });
  grants.revoke("sample", "p");
  assert.equal(handles[1]?.closed, true);
  assert.equal(handles[2]?.closed, false);
  grants.revoke("sample");
  assert.equal(handles[2]?.closed, true);
});

test("查仓库期间退订不建流，非 git 项目仍能订阅文件", async (t) => {
  const f = fixture(t);
  const git = new GitReader({});
  let opened = 0;
  const hub = new WorkspaceHub({
    git,
    root: () => f.root,
    watch: () => {
      opened++;
      return new Handle() as WatchHandle;
    },
  });
  t.after(() => hub.dispose());
  const off = hub.subscribe("p", "sample", () => {});
  off();
  await pause(50);
  assert.equal(opened, 0);
  hub.subscribe("p", "sample", () => {});
  for (let n = 0; n < 100 && !opened; n++) await pause(10);
  assert.equal(opened, 1);
});

test("git 查不成（没装、坏了）不连累文件监听：流照开", async (t) => {
  const f = fixture(t);
  f.init();
  let opened = 0;
  const hub = new WorkspaceHub({
    git: new GitReader({ git: "/nonexistent/git" }),
    root: () => f.root,
    watch: () => {
      opened++;
      return new Handle() as WatchHandle;
    },
  });
  t.after(() => hub.dispose());
  const notices: unknown[] = [];
  hub.subscribe("p", "sample", (n) => notices.push(n));
  for (let n = 0; n < 100 && !opened; n++) await pause(10);
  assert.equal(opened, 1);
  assert.deepEqual(notices, []);
});
