import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import type { FolderListing } from "../../contract/chat/folders.ts";
import { type Project, readProjects } from "../../contract/chat/views.ts";
import type { EventHub } from "../../http/events-hub.ts";
import type { JsonFile } from "../../store/json-file.ts";

/**
 * 项目就是本机的一个文件夹（adr-017 §1）。弹系统的选文件夹框、在访达中显示由入口注入，service 不认识 Electron。
 * 移除只是从清单拿掉，不碰文件夹；它的对话交给 onRemoved 一起删。
 */
export interface ProjectDeps {
  /** 弹框选文件夹；主人取消回 undefined */
  pickFolder(): Promise<string | undefined>;
  reveal(dir: string): void;
  onRemoved(projectId: string): void;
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
    this.projects = readProjects(
      (file.read() as { projects?: unknown } | null)?.projects,
    );
  }

  list(): Project[] {
    return this.projects;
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
    this.projects = this.projects.filter((p) => p.id !== id);
    this.changed();
    this.deps.onRemoved(id);
    return this.projects;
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

  open(id: string): void {
    this.deps.reveal(this.get(id).path);
  }

  flush(): void {
    this.file.flush();
  }

  private changed(): void {
    this.file.write({ projects: this.projects });
    this.events.publish("projects.changed", this.projects);
  }
}

const FOLDERS_MAX = 1000;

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
