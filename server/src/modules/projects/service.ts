import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { branchNameOk } from "../../contract/chat/branch-name.ts";
import type { FolderListing } from "../../contract/chat/folders.ts";
import {
  PROJECT_VARS_MAX,
  VAR_PURPOSE_MAX,
  VAR_VALUE_MAX,
  varNameOk,
} from "../../contract/chat/project-vars.ts";
import {
  type Project,
  type ProjectBranches,
  type ProjectVar,
  readProjects,
} from "../../contract/chat/views.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { VarValues } from "./vars.ts";

/**
 * 项目就是本机的一个文件夹（adr-017 §1）。弹系统的选文件夹框、在访达中显示由入口注入，service 不认识 Electron。
 * 移除只是从清单拿掉，不碰文件夹；它的对话交给 onRemoved 一起删。
 */
export interface ProjectDeps {
  /** 弹框选文件夹；主人取消回 undefined */
  pickFolder(): Promise<string | undefined>;
  reveal(dir: string): void;
  onRemoved(projectId: string): void;
  /** 环境变量的值（加密另存，adr-031 §2）；不给就不能填值（测试） */
  values?: VarValues;
  /** 读仓库的分支（adr-031 §3）；不给就都当不是仓库（测试） */
  git?: {
    isRepo(dir: string): Promise<boolean>;
    remoteDefault(dir: string): Promise<string | undefined>;
    listBranches(dir: string): Promise<string[]>;
  };
}

export class ProjectService {
  private readonly file: JsonFile;
  private readonly events: EventHub;
  private readonly deps: ProjectDeps;
  private projects: Project[];

  constructor(file: JsonFile, events: EventHub, deps: ProjectDeps) {
    this.file = file;
    this.events = events;
    this.deps = deps;
    // missing 是列出时现查的，不存：存盘里混进来的不认
    this.projects = readProjects(
      (file.read() as { projects?: unknown } | null)?.projects,
    ).map(({ missing: _missing, ...p }) => p);
  }

  /** 列给界面：每条变量带上「填过值没有」，值本身不给；文件夹不在了的那一项带 missing */
  list(): Project[] {
    return this.projects.map((p) => this.shown(p));
  }

  /** 这个项目给 AI 的变量清单（带 set） */
  varsOf(id: string): ProjectVar[] {
    const p = this.projects.find((x) => x.id === id);
    return p ? (this.shown(p).vars ?? []) : [];
  }

  /**
   * 加或改一条：value 给了就加密存值（空串表示清掉值、留着名字），不给就只改用途。
   * 名字不对、用途太长、条数超了报参数不对
   */
  async setVar(
    id: string,
    name: string,
    purpose: string,
    value?: string,
  ): Promise<Project> {
    const p = this.get(id);
    if (!varNameOk(name)) throw new ApiError(ERRORS.invalid, { field: "name" });
    if (purpose.length > VAR_PURPOSE_MAX)
      throw new ApiError(ERRORS.invalid, { field: "purpose" });
    if (value !== undefined && value.length > VAR_VALUE_MAX)
      throw new ApiError(ERRORS.invalid, { field: "value" });
    const vars = p.vars ?? [];
    const had = vars.some((v) => v.name === name);
    if (!had && vars.length >= PROJECT_VARS_MAX)
      throw new ApiError(ERRORS.invalid, { field: "name" });
    if (value !== undefined) {
      const values = this.deps.values;
      if (!values) throw new ApiError(ERRORS.invalid, { field: "value" });
      if (value === "") values.drop(id, name);
      else await values.set(id, name, value);
    }
    const entry = { name, purpose };
    this.replace(id, {
      vars: had
        ? vars.map((v) => (v.name === name ? entry : v))
        : [...vars, entry],
    });
    return this.shown(this.get(id));
  }

  deleteVar(id: string, name: string): Project {
    const p = this.get(id);
    this.deps.values?.drop(id, name);
    this.replace(id, {
      vars: (p.vars ?? []).filter((v) => v.name !== name),
    });
    return this.shown(this.get(id));
  }

  /** 选基础分支用：是不是仓库、有哪些分支、远端默认的是哪个、主人选过哪个 */
  async branches(id: string): Promise<ProjectBranches> {
    // 文件夹不在时 git 起不来，isRepo 是 false：以前就回了「不是 git 仓库」，主人以为项目变了样
    const p = this.present(id);
    const git = this.deps.git;
    if (!git || !(await git.isRepo(p.path)))
      return { repo: false, branches: [] };
    const [branches, remote] = await Promise.all([
      git.listBranches(p.path),
      git.remoteDefault(p.path),
    ]);
    return {
      repo: true,
      branches,
      ...(remote ? { remoteDefault: remote } : {}),
      ...(p.base ? { base: p.base } : {}),
    };
  }

  /** 手动选基础分支；null 表示回到跟远端的默认分支 */
  setBase(id: string, base: string | null): Project {
    this.get(id);
    if (base !== null && !branchNameOk(base))
      throw new ApiError(ERRORS.invalid, { field: "base" });
    this.projects = this.projects.map((p) => {
      if (p.id !== id) return p;
      const { base: _, ...rest } = p;
      return base === null ? rest : { ...rest, base };
    });
    this.changed();
    return this.shown(this.get(id));
  }

  /** 新对话开不开独立工作区；开（默认）就不存 */
  setWorktree(id: string, on: boolean): Project {
    this.get(id);
    this.projects = this.projects.map((p) => {
      if (p.id !== id) return p;
      const { worktree: _, ...rest } = p;
      return on ? rest : { ...rest, worktree: false };
    });
    this.changed();
    return this.shown(this.get(id));
  }

  /** 起 agent 进程时用：解开这个项目填过的变量；解不开的名字在 missing 里 */
  async envOf(
    id: string,
  ): Promise<{ env: Record<string, string>; missing: string[] }> {
    const vars = this.varsOf(id).filter((v) => v.set);
    if (vars.length === 0 || !this.deps.values) return { env: {}, missing: [] };
    return this.deps.values.open(id, vars);
  }

  get(id: string): Project {
    const p = this.projects.find((x) => x.id === id);
    if (!p) throw new ApiError(ERRORS.chatProjectNotFound, { id });
    return p;
  }

  /** 不给路径就弹框；同一个文件夹加第二次回原来那个。主人取消了回 undefined */
  async add(dir?: string): Promise<Project | undefined> {
    const picked = dir ?? (await this.deps.pickFolder());
    if (picked === undefined) return undefined;
    const abs = path.resolve(picked);
    if (!fs.statSync(abs, { throwIfNoEntry: false })?.isDirectory())
      throw new ApiError(ERRORS.chatBadPath, { path: abs });
    const same = this.projects.find((p) => p.path === abs);
    if (same) return same;
    const project: Project = {
      id: randomUUID(),
      name: path.basename(abs) || abs,
      path: abs,
      addedAt: Date.now(),
    };
    this.projects = [...this.projects, project];
    this.changed();
    return project;
  }

  /**
   * 列一个文件夹下面的文件夹（网页里选项目文件夹用，浏览器里没有系统的选文件夹框）：不给就列个人目录。
   * 只列文件夹、不列点开头的；读不了的（没权限、不是文件夹）报路径不对
   */
  folders(dir?: string): FolderListing {
    const home = os.homedir();
    const abs = path.resolve(dir ?? home);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      throw new ApiError(ERRORS.chatBadPath, { path: abs });
    }
    const names = entries
      .filter((e) => !e.name.startsWith(".") && isDir(abs, e))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const parent = path.dirname(abs);
    return {
      path: abs,
      ...(parent === abs ? {} : { parent }),
      home,
      folders: names
        .slice(0, FOLDERS_MAX)
        .map((name) => ({ name, path: path.join(abs, name) })),
      ...(names.length > FOLDERS_MAX ? { truncated: true as const } : {}),
    };
  }

  /** 只弹选文件夹框，不加项目 */
  pickFolder(): Promise<string | undefined> {
    return this.deps.pickFolder();
  }

  delete(id: string): Project[] {
    this.get(id);
    // 先让对话那边收（趁项目还查得到：下级的工作区是从项目目录开出来的，收它要知道项目在哪），再把项目拿掉。
    // 以前反过来：项目先没了，收工作区时查不到项目就抛错，项目删了、对话却全留下成了孤儿
    this.deps.onRemoved(id);
    this.projects = this.projects.filter((p) => p.id !== id);
    this.changed();
    this.deps.values?.drop(id);
    // 回的清单要和 list() 一个样（带上每个变量填没填）：界面拿它盖缓存，少了这一项，其余项目的变量全显示成没填
    return this.list();
  }

  /** 项目里的路径是什么；跑出项目根的一律当不存在（不替别处探路） */
  pathKind(id: string, rel: string): "file" | "dir" | "missing" {
    const root = this.get(id).path;
    const abs = path.resolve(root, rel);
    const inside = path.relative(root, abs);
    if (inside.startsWith("..") || path.isAbsolute(inside)) return "missing";
    const st = fs.statSync(abs, { throwIfNoEntry: false });
    return st?.isDirectory() ? "dir" : st?.isFile() ? "file" : "missing";
  }

  /** 在访达中显示：文件夹不在时系统那头什么都不做也不报错，这里先拦下直说 */
  open(id: string): void {
    this.deps.reveal(this.present(id).path);
  }

  flush(): void {
    this.file.flush();
    this.deps.values?.flush();
  }

  /** 要动项目文件夹的操作用：文件夹不在了就直说（带路径），不让后面的 git、系统调用去报别的 */
  private present(id: string): Project {
    const p = this.get(id);
    if (!folderThere(p.path))
      throw new ApiError(ERRORS.chatProjectDirMissing, { path: p.path });
    return p;
  }

  private shown(p: Project): Project {
    const values = this.deps.values;
    // 没有钥匙串时值是明文存的：界面写明（adr-031 §2）
    const plain = values?.plain ? { plainSecrets: true } : {};
    const gone = folderThere(p.path) ? {} : { missing: true };
    if (!p.vars) return { ...p, ...plain, ...gone };
    return {
      ...p,
      ...plain,
      ...gone,
      vars: p.vars.map((v) => ({
        name: v.name,
        purpose: v.purpose,
        set: values?.has(p.id, v.name) ?? false,
      })),
    };
  }

  private replace(id: string, patch: Partial<Project>): void {
    this.projects = this.projects.map((p) =>
      p.id === id ? { ...p, ...patch } : p,
    );
    this.changed();
  }

  /** 存盘的不带 set（按加密的那份现算），推给界面的带 */
  private changed(): void {
    this.file.write({
      projects: this.projects.map((p) =>
        p.vars
          ? {
              ...p,
              vars: p.vars.map((v) => ({ name: v.name, purpose: v.purpose })),
            }
          : p,
      ),
    });
    this.events.publish("projects.changed", this.list());
  }
}

const FOLDERS_MAX = 1000;

/** 项目的文件夹现在在不在：被删、挪走、外接盘没挂上、原处成了文件都算不在 */
function folderThere(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

/** 是不是文件夹：指向文件夹的软链也算（主人常把项目软链到别处） */
function isDir(parent: string, e: fs.Dirent): boolean {
  if (e.isDirectory()) return true;
  if (!e.isSymbolicLink()) return false;
  return (
    fs
      .statSync(path.join(parent, e.name), { throwIfNoEntry: false })
      ?.isDirectory() ?? false
  );
}
