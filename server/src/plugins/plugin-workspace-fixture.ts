import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { TestContext } from "node:test";
import { ApiError, ERRORS } from "../contract/api/errors.ts";
import type { OpenRequest } from "../contract/open.ts";
import { readManifest } from "../contract/plugins/manifest.ts";
import { EventHub } from "../http/events-hub.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import { WorkspaceGrants } from "../modules/workspace/grants.ts";
import { WorkspaceHub } from "../modules/workspace/hub.ts";
import { PushRequests } from "../modules/workspace/pushes.ts";
import { GrantRequests } from "../modules/workspace/requests.ts";
import { WorkspaceService } from "../modules/workspace/service.ts";
import { JsonFile } from "../store/json-file.ts";
import { GitReader } from "../workspace/git.ts";
import { GitWriter } from "../workspace/git-write.ts";
import { fixture } from "../workspace/test-fixture.ts";
import type { WatchHandle } from "../workspace/watch.ts";
import { handlePluginApi, type PluginApiDeps } from "./plugin-api.ts";
import { closePluginStreams } from "./plugin-streams.ts";

/**
 * 插件工作区接口的测试夹具：一个真的临时仓库、一个声明了工作区权限的假插件、整套工作区服务。
 * plugin-workspace.test.ts（读）和 plugin-workspace-write.test.ts（更新、推送）共用。
 */
class Handle extends EventEmitter {
  closed = false;
  close() {
    this.closed = true;
  }
}
export function setup(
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
    writer: new GitWriter({}),
    pushes: new PushRequests(events),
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
