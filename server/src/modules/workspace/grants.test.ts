import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { EventHub } from "../../http/events-hub.ts";
import { JsonFile } from "../../store/json-file.ts";
import { apiCode, fixture } from "../../workspace/test-fixture.ts";
import { WorkspaceGrants } from "./grants.ts";
import { GrantRequests } from "./requests.ts";

test("授权绑定来源、替换同项目记录、按项目撤销、逐项恢复存盘", (t) => {
  const f = fixture(t);
  const file = new JsonFile(f.root, "grants.json");
  const events = new EventHub();
  const changed: unknown[] = [];
  events.subscribe((e) => changed.push(e));
  const grants = new WorkspaceGrants(file, events);
  t.after(() => {
    grants.flush();
    rmSync(f.root, { recursive: true, force: true });
  });
  grants.grant("sample", "source-a", "p", { files: true, git: false });
  assert.equal(grants.allowed("sample", "source-a", "p", "files"), true);
  assert.equal(grants.allowed("sample", "source-b", "p", "files"), false);
  assert.equal(grants.allowed("sample", "source-a", "p", "git"), false);
  grants.grant("sample", "source-b", "p", { files: false, git: true });
  assert.equal(grants.list().length, 1);
  assert.equal(grants.allowed("sample", "source-a", "p", "files"), false);
  grants.grant("sample", "source-b", "q", { files: true, git: true });
  grants.revoke("sample", "p");
  assert.deepEqual(
    grants.list().map((g) => g.project),
    ["q"],
  );
  grants.flush();
  assert.deepEqual(new WorkspaceGrants(file, events).list(), grants.list());
  const saved = grants.list()[0];
  writeFileSync(
    path.join(f.root, "grants.json"),
    JSON.stringify({
      grants: [
        saved,
        null,
        {},
        { ...saved, files: "read" },
        { ...saved, at: -1 },
      ],
    }),
  );
  assert.deepEqual(new WorkspaceGrants(file, events).list(), grants.list());
  grants.revoke("sample");
  assert.deepEqual(grants.list(), []);
  assert.equal(changed.length, 5);
});

test("授权请求：已授权零事件、同项目共用 Promise、允许前先存授权、拒绝与取消", async (t) => {
  const events = new EventHub();
  const grants = new WorkspaceGrants(new JsonFile(undefined, "g"), events);
  t.after(() => grants.flush());
  const requests = new GrantRequests(grants, events, (id) => ({
    id,
    name: "Project",
    path: "/project",
  }));
  t.after(() => requests.dispose());
  const seen: string[] = [];
  events.subscribe((e) => seen.push(e.type));
  const caps = { files: true, git: true };
  grants.grant("sample", "s", "p", caps);
  seen.length = 0;
  assert.equal(await requests.request("sample", "s", "p", caps), true);
  assert.deepEqual(seen, []);
  const waiting = requests.request("sample", "s", "q", caps);
  assert.equal(requests.request("sample", "s", "q", caps), waiting);
  const first = requests.pending()[0];
  assert.ok(first);
  assert.deepEqual(first.project, {
    id: "q",
    name: "Project",
    path: "/project",
  });
  requests.answer(first.requestId, true);
  assert.equal(await waiting, true);
  assert.equal(grants.allowed("sample", "s", "q", "git"), true);
  assert.deepEqual(seen, [
    "workspace.grantRequested",
    "workspace.grantsChanged",
    "workspace.grantClosed",
  ]);
  assert.throws(
    () => requests.answer(first.requestId, true),
    apiCode(40001, "requestId"),
  );
  const denied = requests.request("sample", "s", "r", caps);
  const second = requests.pending()[0];
  assert.ok(second);
  requests.answer(second.requestId, false);
  assert.equal(await denied, false);
  // 刚被拒：同插件同项目十分钟内不再弹卡，直接回 false
  const before = seen.length;
  const blocked = requests.request("sample", "s", "r", caps);
  assert.equal(requests.pending().length, 0, "冷却期不弹卡");
  assert.equal(seen.length, before);
  assert.equal(await blocked, false);
  const cancelled = requests.request("sample", "s", "c", caps);
  requests.cancelPlugin("other");
  assert.equal(requests.pending().length, 1);
  requests.cancelPlugin("sample");
  assert.equal(await cancelled, false);
  assert.deepEqual(requests.pending(), []);
  // 插件停用取消的不算拒绝：再请求照常弹卡
  const again = requests.request("sample", "s", "c", caps);
  assert.equal(requests.pending().length, 1);
  requests.cancelPlugin("sample");
  assert.equal(await again, false);
});

test("授权卡十分钟超时，resolve false 并通知关闭", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const events = new EventHub();
  const grants = new WorkspaceGrants(new JsonFile(undefined, "g"), events);
  const requests = new GrantRequests(grants, events, (id) => ({
    id,
    name: id,
    path: "/p",
  }));
  t.after(() => {
    requests.dispose();
    grants.flush();
  });
  const seen: string[] = [];
  events.subscribe((e) => seen.push(e.type));
  const answer = requests.request("sample", "s", "p", {
    files: true,
    git: false,
  });
  t.mock.timers.tick(600_000);
  assert.equal(await answer, false);
  assert.deepEqual(seen, ["workspace.grantRequested", "workspace.grantClosed"]);
  assert.deepEqual(requests.pending(), []);
});

test("拒绝后冷却十分钟：期间不弹卡，过了照常问", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const events = new EventHub();
  const grants = new WorkspaceGrants(new JsonFile(undefined, "g"), events);
  const requests = new GrantRequests(grants, events, (id) => ({
    id,
    name: id,
    path: "/p",
  }));
  t.after(() => {
    requests.dispose();
    grants.flush();
  });
  const caps = { files: true, git: false };
  const first = requests.request("sample", "s", "p", caps);
  requests.answer(requests.pending()[0]?.requestId ?? "", false);
  assert.equal(await first, false);
  t.mock.timers.tick(600_000 - 1);
  const blocked = requests.request("sample", "s", "p", caps);
  assert.equal(requests.pending().length, 0);
  assert.equal(await blocked, false);
  assert.equal(
    requests.request("sample", "s", "other", caps) instanceof Promise,
    true,
  );
  assert.equal(requests.pending().length, 1, "别的项目不受影响");
  t.mock.timers.tick(1);
  void requests.request("sample", "s", "p", caps);
  assert.equal(requests.pending().length, 2, "冷却过了照常弹卡");
});
