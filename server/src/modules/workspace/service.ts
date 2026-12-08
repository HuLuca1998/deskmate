import type { Project } from "../../contract/chat/views.ts";
import type { GitReader, RepoInfo } from "../../workspace/git.ts";
import { realRoot } from "../../workspace/paths.ts";
import type { WorkspaceGrants } from "./grants.ts";
import type { WorkspaceHub } from "./hub.ts";
import type { GrantRequests } from "./requests.ts";

/** 主人授权接口与插件只读接口共用的工作区服务。 */
export class WorkspaceService {
  readonly grants: WorkspaceGrants;
  readonly requests: GrantRequests;
  readonly hub: WorkspaceHub;
  readonly git: GitReader;
  private projects: { list(): Project[]; get(id: string): Project };
  private roots = new Map<string, Promise<string>>();
  private repos = new Map<string, Promise<RepoInfo>>();
  private off: () => void;
  constructor(o: {
    grants: WorkspaceGrants;
    requests: GrantRequests;
    hub: WorkspaceHub;
    projects: WorkspaceService["projects"];
    git: GitReader;
  }) {
    this.grants = o.grants;
    this.requests = o.requests;
    this.hub = o.hub;
    this.git = o.git;
    this.projects = o.projects;
    this.off = this.grants.onRevoke((plugin, project) =>
      this.hub.dropOwner(plugin, project),
    );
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
  listGrants() {
    return { grants: this.grants.list(), pending: this.requests.pending() };
  }
  dispose(): void {
    this.requests.dispose();
    this.hub.dispose();
    this.grants.flush();
    this.off();
  }
}
