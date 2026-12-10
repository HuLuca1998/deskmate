/**
 * sdk 的工作区那一半（ctx.workspace、ctx.git，adr-020 §4）。和 sdk-runtime.ts 一样跑在插件的沙箱页面里，
 * 由协议发到 deskmate-plugin://<id>/__deskmate/sdk-workspace.js；不许 import 任何东西（类型除外）。
 */

import type * as SDK from "./sdk-types.ts";

/**
 * 对话工作台里的视图页面属于哪个对话、哪个项目（插件接口 1.9，adr-023）：宿主写在页面地址里。
 * 规则和 contract/workbench.ts 的 readViewContext 一样，这里另写一份（sdk 只许引 sdk 模块）。
 */
export function readView(
  search: string | undefined,
): SDK.ViewContext | undefined {
  const q = new URLSearchParams(search ?? "");
  const id = q.get("view");
  const session = q.get("session");
  const project = q.get("project");
  if (!id || !/^[a-z][a-z0-9-]{0,31}$/.test(id)) return undefined;
  if (!session || !/^[a-zA-Z0-9_-]{1,64}$/.test(session)) return undefined;
  if (!project || project.length > 128) return undefined;
  return { id, session, project };
}

/** 工作区 SDK 独立工厂；监听按项目合并，在每个 hello 后恢复。 */
export function createWorkspace(
  es: InstanceType<SDK.PageGlobals["EventSource"]>,
  call: <T>(action: string, body?: unknown) => Promise<T>,
) {
  let stream: string | undefined;
  const watches = new Map<
    string,
    Set<(n: SDK.WorkspaceInvalidation) => void>
  >();
  const query = (action: string, project: string, opts: object = {}) =>
    `${action}?${new URLSearchParams(
      Object.entries({ project, ...opts })
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, String(v)]),
    )}`;
  const reset = (project: string) => {
    for (const fn of watches.get(project) ?? [])
      fn({
        project,
        epoch: 0,
        seq: 0,
        invalidatedDirs: [],
        invalidatedFiles: [],
        dirsOnly: false,
        git: { worktree: false, shared: false },
        resyncRequired: true,
      });
  };
  const subscribe = (project: string) => {
    if (!stream) return;
    const current = stream;
    void call("workspace.watch", { stream, project })
      .then(() => {
        if (current === stream) reset(project);
      })
      .catch(() => {});
  };
  es.addEventListener("hello", (e) => {
    const next = JSON.parse(e.data) as { stream?: unknown };
    if (typeof next.stream !== "string") return;
    stream = next.stream;
    for (const project of watches.keys()) subscribe(project);
  });
  es.addEventListener("workspace.invalidated", (e) => {
    const n = JSON.parse(e.data) as SDK.WorkspaceInvalidation;
    for (const fn of watches.get(n.project) ?? []) fn(n);
  });
  es.addEventListener("resync", () => {
    for (const project of watches.keys()) reset(project);
  });
  const workspace: SDK.PluginContext["workspace"] = {
    projects: () => call("workspace.projects"),
    request: async (project) =>
      (await call<{ granted: boolean }>("workspace.request", { project }))
        .granted,
    list: (project, dir, opts) =>
      call(query("workspace.list", project, { dir, ...opts })),
    stat: (project, paths) => call("workspace.stat", { project, paths }),
    read: (project, path, opts) =>
      call(query("workspace.read", project, { path, ...opts })),
    contentUrl: (project, path) =>
      `/__api/v1/${query("workspace.content", project, { path })}`,
    watch(project, fn) {
      let fns = watches.get(project);
      if (!fns) {
        fns = new Set();
        watches.set(project, fns);
        subscribe(project);
      }
      const set = fns;
      const listener = (n: SDK.WorkspaceInvalidation) => fn(n);
      set.add(listener);
      return () => {
        if (!set.delete(listener) || set.size) return;
        watches.delete(project);
        if (stream)
          void call("workspace.unwatch", { stream, project }).catch(() => {});
      };
    },
  };
  const git = Object.fromEntries(
    "repo status log refs worktrees stashes numstat diff commit commitFiles"
      .split(" ")
      .map((method) => [
        method,
        (project: string, arg?: string | object, opts?: object) =>
          call(
            query(
              `git.${method}`,
              project,
              typeof arg === "string" ? { path: arg, ...opts } : arg,
            ),
          ),
      ]),
  ) as unknown as SDK.PluginContext["git"];
  // 写操作走 POST（adr-025 §5）
  git.update = (project, opts) => call("git.update", { project, ...opts });
  git.push = (project, opts) => call("git.push", { project, ...opts });
  return { workspace, git };
}
