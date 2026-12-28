import fs from "node:fs";
import type { SessionStore, StoredSession } from "../../chat/store.ts";
import type { ChatEvent } from "../../contract/chat/events.ts";
import type { KeptSpace } from "../../contract/chat/views.ts";
import type { ProjectService } from "../projects/service.ts";
import {
  closeChatSpace,
  deleteKeptSpace,
  keptSpaces,
  reopenChatSpace,
} from "./chat-space.ts";
import type { ChatSpaces } from "./service-core.ts";

/**
 * 会话服务里和「对话在哪个目录干活」有关的那几件事（adr-031 §4–§5）：归档时收、取消归档和起进程前重开、
 * 启动补清、留着的清单。从 service.ts 拆出来只是因为那个文件到了行数上限，不是另一层抽象。
 */
export class SessionSpaces {
  private readonly o: {
    store: SessionStore;
    projects: () => ProjectService;
    chatSpaces: ChatSpaces | undefined;
    note(id: string, event: ChatEvent): void;
    cwdOf(id: string): string;
  };

  constructor(o: SessionSpaces["o"]) {
    this.o = o;
  }

  /** 项目下「留着的工作区」（adr-031 §5） */
  kept(projectId: string): Promise<KeptSpace[]> {
    const p = this.o.projects().get(projectId);
    return keptSpaces(this.o.chatSpaces, this.o.store.list(), p);
  }

  /** 主人在清单里点了删除（看过会丢什么）：只认工作区根下面、对话没在用的目录 */
  deleteKept(projectId: string, dir: string): Promise<KeptSpace[]> {
    const p = this.o.projects().get(projectId);
    return deleteKeptSpace(this.o.chatSpaces, this.o.store.list(), p, dir).then(
      () => this.kept(projectId),
    );
  }

  /** 启动时补清：已归档对话还留着的工作区，后来变干净了（比如 PR 合了）就清掉，留着的不再重复说 */
  async sweep(): Promise<void> {
    for (const s of this.o.store.list())
      if (s.archivedAt !== undefined && s.cwd && !s.parent)
        await this.close(s.id, true).catch(() => undefined);
  }

  async close(id: string, quiet = false): Promise<void> {
    const s = this.o.store.get(id);
    if (s) await this.closer(s, quiet)();
  }

  /** 先把对话和项目读出来，回一个之后再收的函数：删对话时要等下级的工作区先收，那时记录已经没了 */
  closer(s: StoredSession, quiet = true): () => Promise<void> {
    const project = this.o
      .projects()
      .list()
      .find((p) => p.id === s.projectId);
    if (!project) return async () => {};
    // 删对话时也走这里：查完对话可能已经没了，就不记
    const note = (text: string) => {
      if (this.o.store.get(s.id))
        this.o.note(s.id, { t: Date.now(), type: "notice", text });
    };
    return () =>
      closeChatSpace(this.o.chatSpaces, s, project.path, note, quiet);
  }

  /** 起进程前（归档后直接说话也走这里）：干活的目录没了就先处理好，不让 agent 悄悄落到别处 */
  ready(id: string): Promise<void> {
    const s = this.o.store.get(id);
    if (!s || s.archivedAt !== undefined) return Promise.resolve();
    if (s.parent) {
      this.relocate(s);
      return Promise.resolve();
    }
    return this.reopen(id);
  }

  /** 取消归档：工作区已经清掉了就重新开一个，对话里说明是新开的；开不出来也要说 */
  async reopen(id: string): Promise<void> {
    const s = this.o.store.get(id);
    if (!s) return;
    const project = this.o.projects().get(s.projectId);
    // 项目的文件夹不在（挪走了、外接盘没挂上）：现在开不了不等于以后开不了。存着的工作区不动、也不说话——
    // 起进程那一步自己会报「项目的文件夹不在了」；文件夹回来以后再走到这里照常重开。
    // 以前当成「开不出来」把 cwd、branch、base 抹掉，文件夹回来后这个对话永久改在主检出里干
    if (!folderThere(project.path)) return;
    const got = await reopenChatSpace(this.o.chatSpaces, project, s);
    const now = this.o.store.get(id);
    if (!got || !now) return;
    if (got.fields) {
      this.o.store.put({ ...now, ...got.fields });
      this.say(
        id,
        `Deskmate: the earlier worktree of this conversation had been cleaned up; a new one was created from ${got.fields.base} (branch ${got.fields.branch}). Earlier uncommitted work is not in it.`,
      );
      return;
    }
    // 开不出来：以前什么都不说，标题栏还显示着工作区和分支，agent 实际已经在主人的主检出里改东西。
    // 把记着的工作区拿掉（界面跟着变），并在对话里说清楚
    const { cwd: _cwd, branch, base: _base, ...rest } = now;
    this.o.store.put(rest);
    // 为什么开不出来照实带上（git 的报错在里面）：主人才知道去修什么
    this.say(
      id,
      `Deskmate: the separate worktree of this conversation is gone and could not be recreated${got.reason ? ` (${got.reason})` : ""}.${branch ? ` Branch ${branch} was left as it is.` : ""} From now on this conversation works directly in the project folder.`,
    );
  }

  /**
   * 下级干活的目录没了（它自己的工作区归档时清掉了、跟着的上级工作区清掉了，后来又被叫回来）：
   * 改跟上级现在干活的目录，并告诉它。以前是悄悄落到项目的主检出，它还以为自己在隔离的分支上
   */
  private relocate(s: StoredSession): void {
    if (!s.parent || !s.cwd || fs.existsSync(s.cwd)) return;
    if (!this.o.store.get(s.parent)) return;
    const lead = this.o.cwdOf(s.parent);
    const { cwd: _cwd, branch, ...rest } = s;
    this.o.store.put({ ...rest, cwd: lead });
    this.say(
      s.id,
      `Deskmate: the folder you were working in (${s.cwd}${branch ? `, branch ${branch}` : ""}) no longer exists. You are now working in your lead's folder, ${lead}; changes you make there are shared with your lead. Anything left only in the old folder is not available.`,
    );
  }

  private say(id: string, text: string): void {
    this.o.note(id, { t: Date.now(), type: "notice", text });
  }
}

/** 项目的文件夹现在在不在（原处成了文件也算不在） */
function folderThere(dir: string): boolean {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
}
