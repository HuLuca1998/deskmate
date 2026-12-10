import assert from "node:assert/strict";
import test from "node:test";
import {
  applyGrantClosed,
  applyGrantRequested,
  applyGrantsChanged,
  dedupePendingRequests,
  pickActiveRequest,
  readGrantClosed,
  readGrantRequest,
  readWorkspaceGrant,
  readWorkspaceGrants,
  readWorkspaceGrantsSnapshot,
  removePendingRequest,
  stepRequestId,
  upsertPendingRequest,
  type WorkspaceGrantRequest,
} from "./workspace-grants.ts";

function makeReq(overrides: Partial<WorkspaceGrantRequest> = {}): WorkspaceGrantRequest {
  return {
    requestId: "req-1",
    plugin: "code-explorer",
    project: { id: "proj-a", name: "alpha-repo", path: "/tmp/alpha-repo" },
    caps: { files: true, git: true },
    ...overrides,
  };
}

test("readWorkspaceGrant accepts valid entry and rejects malformed ones", () => {
  const valid = readWorkspaceGrant({
    plugin: "code-explorer",
    source: "https://github.com/org/code-explorer",
    project: "proj-a",
    files: true,
    git: false,
    at: 1700000000000,
  });
  assert.deepEqual(valid, {
    plugin: "code-explorer",
    source: "https://github.com/org/code-explorer",
    project: "proj-a",
    files: true,
    git: false,
    at: 1700000000000,
  });

  // Invalid plugin id (uppercase / leading digit)
  assert.equal(
    readWorkspaceGrant({ plugin: "BadPlugin", source: "x", project: "p", files: true, git: false, at: 1 }),
    undefined,
  );
  // Missing source or project
  assert.equal(
    readWorkspaceGrant({ plugin: "code-explorer", source: "", project: "p", files: true, git: false, at: 1 }),
    undefined,
  );
  assert.equal(
    readWorkspaceGrant({ plugin: "code-explorer", source: "x", project: "", files: true, git: false, at: 1 }),
    undefined,
  );
  // Non-boolean caps or invalid timestamp
  assert.equal(
    readWorkspaceGrant({ plugin: "code-explorer", source: "x", project: "p", files: "yes", git: false, at: 1 }),
    undefined,
  );
  assert.equal(
    readWorkspaceGrant({ plugin: "code-explorer", source: "x", project: "p", files: true, git: false, at: -5 }),
    undefined,
  );
  assert.equal(
    readWorkspaceGrant({
      plugin: "code-explorer",
      source: "x",
      project: "p",
      files: true,
      git: false,
      at: Number.NaN,
    }),
    undefined,
  );
  assert.equal(readWorkspaceGrant(null), undefined);
  assert.equal(readWorkspaceGrant([]), undefined);
});

test("readWorkspaceGrants deduplicates by plugin+project keeping newest and sorts descending by time", () => {
  const list = readWorkspaceGrants({
    grants: [
      { plugin: "code-explorer", source: "s1", project: "proj-a", files: true, git: false, at: 100 },
      { plugin: "code-explorer", source: "s1", project: "proj-a", files: true, git: true, at: 300 },
      { plugin: "code-explorer", source: "s1", project: "proj-b", files: false, git: true, at: 200 },
      { plugin: "INVALID", source: "s1", project: "proj-c", files: true, git: true, at: 400 },
      "garbage",
    ],
  });
  assert.equal(list.length, 2);
  assert.equal(list[0]?.project, "proj-a");
  assert.equal(list[0]?.git, true);
  assert.equal(list[0]?.at, 300);
  assert.equal(list[1]?.project, "proj-b");
  assert.equal(list[1]?.at, 200);
});

test("readGrantRequest validates every field and requires at least one capability", () => {
  const ok = readGrantRequest(makeReq());
  assert.deepEqual(ok, makeReq());

  // Both caps false must be rejected
  assert.equal(readGrantRequest(makeReq({ caps: { files: false, git: false } })), undefined);
  // Invalid plugin id
  assert.equal(readGrantRequest(makeReq({ plugin: "1bad" })), undefined);
  // Missing project fields
  assert.equal(readGrantRequest({ ...makeReq(), project: { id: "p", name: "", path: "/tmp" } }), undefined);
  assert.equal(readGrantRequest({ ...makeReq(), project: { id: "p", name: "n", path: "" } }), undefined);
  // Missing requestId
  assert.equal(readGrantRequest({ ...makeReq(), requestId: "" }), undefined);
  // Non-object
  assert.equal(readGrantRequest(undefined), undefined);
});

test("readGrantClosed validates requestId string", () => {
  assert.equal(readGrantClosed({ requestId: "req-42" }), "req-42");
  assert.equal(readGrantClosed({ requestId: "" }), undefined);
  assert.equal(readGrantClosed({ requestId: 123 }), undefined);
  assert.equal(readGrantClosed(null), undefined);
});

test("upsertPendingRequest deduplicates by requestId and by plugin+project while preserving queue order", () => {
  const r1 = makeReq({ requestId: "r1", project: { id: "p1", name: "alpha", path: "/a" } });
  const r2 = makeReq({ requestId: "r2", project: { id: "p2", name: "beta", path: "/b" } });
  const r1DupId = makeReq({
    requestId: "r1",
    project: { id: "p1", name: "alpha", path: "/a" },
    caps: { files: true, git: false },
  });
  const r2SamePair = makeReq({
    requestId: "r2-new",
    project: { id: "p2", name: "beta", path: "/b" },
    caps: { files: false, git: true },
  });

  let queue: WorkspaceGrantRequest[] = [];
  queue = upsertPendingRequest(queue, r1);
  queue = upsertPendingRequest(queue, r2);
  queue = upsertPendingRequest(queue, r1DupId);
  queue = upsertPendingRequest(queue, r2SamePair);

  assert.equal(queue.length, 2);
  assert.equal(queue[0]?.requestId, "r1");
  assert.equal(queue[0]?.caps.git, false);
  assert.equal(queue[1]?.requestId, "r2-new");
  assert.equal(queue[1]?.caps.files, false);
});

test("readWorkspaceGrantsSnapshot restores grants and deduplicated pending cards for startup/reconnect", () => {
  const snapshot = readWorkspaceGrantsSnapshot({
    grants: [
      { plugin: "code-explorer", source: "s1", project: "p1", files: true, git: true, at: 500 },
      { plugin: "bad!", source: "s1", project: "p2", files: true, git: true, at: 600 },
    ],
    pending: [
      makeReq({ requestId: "r1", project: { id: "p2", name: "beta", path: "/b" } }),
      makeReq({ requestId: "r1", project: { id: "p2", name: "beta", path: "/b" } }),
      makeReq({ requestId: "r2", project: { id: "p2", name: "beta", path: "/b" } }),
      makeReq({ requestId: "r3", project: { id: "p3", name: "gamma", path: "/c" } }),
      { requestId: "broken" },
    ],
  });

  assert.equal(snapshot.grants.length, 1);
  assert.equal(snapshot.grants[0]?.project, "p1");
  assert.equal(snapshot.pending.length, 2);
  assert.equal(snapshot.pending[0]?.requestId, "r2");
  assert.equal(snapshot.pending[1]?.requestId, "r3");

  assert.deepEqual(readWorkspaceGrantsSnapshot(null), { grants: [], pending: [] });
  assert.deepEqual(dedupePendingRequests("not-an-array"), []);
});

test("state transitions handle grantRequested, grantClosed, and grantsChanged without clobbering", () => {
  const r1 = makeReq({ requestId: "r1", project: { id: "p1", name: "alpha", path: "/a" } });
  const r2 = makeReq({ requestId: "r2", project: { id: "p2", name: "beta", path: "/b" } });

  let state = applyGrantRequested(undefined, r1);
  state = applyGrantRequested(state, r2);
  assert.equal(state.pending.length, 2);

  state = applyGrantsChanged(state, [
    { plugin: "code-explorer", source: "s1", project: "p1", files: true, git: true, at: 10 },
  ]);
  assert.equal(state.grants.length, 1);
  assert.equal(state.pending.length, 2);

  state = applyGrantClosed(state, "r1");
  assert.equal(state.pending.length, 1);
  assert.equal(state.pending[0]?.requestId, "r2");

  // Closing an unknown requestId leaves pending untouched
  const afterUnknown = removePendingRequest(state.pending, "non-existent");
  assert.equal(afterUnknown.length, 1);
  assert.equal(afterUnknown[0]?.requestId, "r2");
});

test("pickActiveRequest and stepRequestId keep selection stable and cycle across queue", () => {
  const r1 = makeReq({ requestId: "r1", project: { id: "p1", name: "alpha", path: "/a" } });
  const r2 = makeReq({ requestId: "r2", project: { id: "p2", name: "beta", path: "/b" } });
  const r3 = makeReq({ requestId: "r3", project: { id: "p3", name: "gamma", path: "/c" } });
  const pending = [r1, r2, r3];

  assert.equal(pickActiveRequest([], undefined), undefined);
  assert.equal(pickActiveRequest(pending, undefined)?.request.requestId, "r1");
  assert.equal(pickActiveRequest(pending, "r2")?.index, 1);
  assert.equal(pickActiveRequest(pending, "gone")?.request.requestId, "r1");

  assert.equal(stepRequestId(pending, "r1", 1), "r2");
  assert.equal(stepRequestId(pending, "r3", 1), "r1");
  assert.equal(stepRequestId(pending, "r1", -1), "r3");
  assert.equal(stepRequestId([], "r1", 1), undefined);
});

test("Git 写（adr-025）：授权记录和待答卡都认得；只要了 Git 写的卡也是有效的卡", () => {
  const grant = { plugin: "ws", source: "s", project: "p", files: true, git: true, at: 1 };
  assert.equal(readWorkspaceGrant(grant)?.gitWrite, undefined);
  assert.equal(readWorkspaceGrant({ ...grant, gitWrite: true })?.gitWrite, true);
  assert.equal(readWorkspaceGrant({ ...grant, gitWrite: "yes" })?.gitWrite, undefined);
  const card = { requestId: "r", plugin: "ws", project: { id: "p", name: "P", path: "/p" } };
  assert.deepEqual(readGrantRequest({ ...card, caps: { files: false, git: false, gitWrite: true } })?.caps, {
    files: false,
    git: false,
    gitWrite: true,
  });
  assert.equal(readGrantRequest({ ...card, caps: { files: false, git: false } }), undefined);
  assert.equal(readGrantRequest({ ...card, caps: { files: false, git: false, gitWrite: false } }), undefined);
});
