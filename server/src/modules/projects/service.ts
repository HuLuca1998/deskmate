import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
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
    const raw = file.read();
    this.projects =
      typeof raw === "object" && raw !== null && "projects" in raw
        ? readProjects((raw as { projects: unknown }).projects)
        : [];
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
    let ok = false;
    try {
      ok = fs.statSync(abs).isDirectory();
    } catch {
      ok = false;
    }
    if (!ok) throw new ApiError(ERRORS.chatBadPath, { path: abs });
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

  delete(id: string): Project[] {
    this.get(id);
    this.projects = this.projects.filter((p) => p.id !== id);
    this.changed();
    this.deps.onRemoved(id);
    return this.projects;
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
