import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { Project } from "../../contract/chat/views.ts";
import type { OpenRequest } from "../../contract/open.ts";
import type { GitReader, RepoInfo } from "../../workspace/git.ts";
import type { GitWriter } from "../../workspace/git-write.ts";
import { realRoot } from "../../workspace/paths.ts";
import type { WorkspaceGrants } from "./grants.ts";
import type { WorkspaceHub } from "./hub.ts";
import type { PushRequests } from "./pushes.ts";
import type { GrantRequests } from "./requests.ts";

/** 主人授权接口与插件只读接口共用的工作区服务。 */
export class WorkspaceService {
  readonly grants: WorkspaceGrants;
  readonly requests: GrantRequests;
  readonly hub: WorkspaceHub;
  readonly git: GitReader;
  /** 更新、推送（adr-025） */
  readonly writer: GitWriter;
  /** 等主人答复的推送确认框 */
  readonly pushes: PushRequests;
  private projects: { list(): Project[]; get(id: string): Project };
  private roots = new Map<string, Promise<string>>();
  private repos = new Map<string, Promise<RepoInfo>>();
  private off: () => void;
  private inFlight = new Map<string, AbortController>();
  private publishOpen: ((request: OpenRequest) => void) | undefined;
  constructor(o: {
    /** 把「打开」请求交给界面（adr-022）；不给就是没有界面可开（测试） */
    open?: (request: OpenRequest) => void;
    grants: WorkspaceGrants;
    requests: GrantRequests;
    hub: WorkspaceHub;
    projects: WorkspaceService["projects"];
    git: GitReader;
    writer: GitWriter;
    pushes: PushRequests;
  }) {
    this.grants = o.grants;
    this.requests = o.requests;
    this.hub = o.hub;
    this.git = o.git;
    this.writer = o.writer;
    this.pushes = o.pushes;
    this.projects = o.projects;
    this.publishOpen = o.open;
    this.off = this.grants.onRevoke((plugin, project) => {
      this.hub.dropOwner(plugin, project);
      this.pushes.cancelPlugin(plugin, project);
      // 撤销当场生效（adr-020 §3）：这个插件对这个项目正在进行的读和 git 查询立刻取消
      for (const [key, live] of this.inFlight) {
        if (
          key !== `${plugin}\0${project}` &&
          !(project === undefined && key.startsWith(`${plugin}\0`))
        )
          continue;
        this.inFlight.delete(key);
        live.abort(
          new ApiError(ERRORS.workspaceNotGranted, {
            project: key.slice(plugin.length + 1),
          }),
        );
      }
    });
  }
  project(id: string): Project {
    return this.projects.get(id);
  }
  listProjects(): { id: string; name: string }[] {
    return this.projects.list().map(({ id, name }) => ({ id, name }));
  }
  root(id: string): Promise<string> {
    const p = this.project(id);
    let root = this.roots.get(p.path);
    if (!root) {
      root = realRoot(p.path);
      this.roots.set(p.path, root);
      void root.catch(() => this.roots.delete(p.path));
    }
    return root;
  }
  repo(id: string): Promise<RepoInfo> {
    const p = this.project(id);
    let repo = this.repos.get(p.path);
    if (!repo) {
      repo = this.root(id).then((root) => this.git.repo(root));
      this.repos.set(p.path, repo);
      void repo.catch(() => this.repos.delete(p.path));
    }
    return repo;
  }
  /**
   * 一个插件对一个项目的「还有效」信号：授权被撤销时响。读文件、git 查询都带着它，
   * 撤销的那一刻正在跑的就地中止，回给插件的是「没授权」。
   */
  revoked(plugin: string, project: string): AbortSignal {
    const key = `${plugin}\0${project}`;
    let live = this.inFlight.get(key);
    if (!live) {
      live = new AbortController();
      this.inFlight.set(key, live);
    }
    return live.signal;
  }
  /** 「打开」中介：宿主不替谁读内容，只把目标转给界面，由界面挑处理的插件（adr-022 §2） */
  open(request: OpenRequest): void {
    this.publishOpen?.(request);
  }
  listGrants() {
    return { grants: this.grants.list(), pending: this.requests.pending() };
  }
  dispose(): void {
    this.requests.dispose();
    this.pushes.dispose();
    this.hub.dispose();
    this.grants.flush();
    this.off();
  }
}
