import assert from "node:assert/strict";
import { test } from "node:test";
import { ROUTES } from "../../contract/api/routes.ts";
import { EventHub } from "../../http/events-hub.ts";
import { Router } from "../../http/router.ts";
import { JsonFile } from "../../store/json-file.ts";
import { GitReader } from "../../workspace/git.ts";
import { GitWriter } from "../../workspace/git-write.ts";
import { apiCode, fixture } from "../../workspace/test-fixture.ts";
import { workspaceApi } from "./api.ts";
import { WorkspaceGrants } from "./grants.ts";
import { WorkspaceHub } from "./hub.ts";
import { PushRequests } from "./pushes.ts";
import { GrantRequests } from "./requests.ts";
import { WorkspaceService } from "./service.ts";

test("主人路由重连列 pending、答复、撤销与参数检查", async (t) => {
  const f = fixture(t);
  const events = new EventHub();
  const grants = new WorkspaceGrants(new JsonFile(undefined, "g"), events);
  const project = (id: string) => ({
    id,
    name: "project",
    path: f.root,
    addedAt: 0,
  });
  const requests = new GrantRequests(grants, events, project);
  const git = new GitReader({});
  const hub = new WorkspaceHub({ git, root: () => f.root });
  const service = new WorkspaceService({
    grants,
    requests,
    hub,
    git,
    projects: { get: project, list: () => [project("p")] },
    writer: new GitWriter({}),
    pushes: new PushRequests(events),
  });
  t.after(() => service.dispose());
  const router = new Router();
  router.addAll(workspaceApi(service));
  const invoke = (
    route: typeof ROUTES.workspaceListGrants,
    body: unknown = null,
  ) => {
    const match = router.match(route.method, route.path);
    assert.ok("handler" in match);
    return match.handler({
      body,
      query: new URLSearchParams(),
      traceId: "test",
    });
  };
  const waiting = requests.request("sample", "source", "p", {
    files: true,
    git: false,
  });
  const list = invoke(ROUTES.workspaceListGrants) as ReturnType<
    WorkspaceService["listGrants"]
  >;
  assert.equal(list.pending.length, 1);
  assert.deepEqual(list.grants, []);
  const id = list.pending[0]?.requestId;
  assert.ok(id);
  invoke(ROUTES.workspaceAnswerGrant, { requestId: id, allow: true });
  assert.equal(await waiting, true);
  assert.equal(grants.allowed("sample", "source", "p", "files"), true);
  invoke(ROUTES.workspaceRevokeGrant, { plugin: "sample", project: "p" });
  assert.deepEqual(grants.list(), []);
  for (const body of [
    { requestId: 1, allow: true },
    { requestId: id, allow: "yes" },
    null,
  ])
    assert.throws(
      () => invoke(ROUTES.workspaceAnswerGrant, body),
      apiCode(40001),
    );
  for (const body of [{ plugin: "../bad" }, { plugin: "sample", project: 1 }])
    assert.throws(
      () => invoke(ROUTES.workspaceRevokeGrant, body),
      apiCode(40001),
    );
});
