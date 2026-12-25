import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import {
  type EnvironmentView,
  type JobRequest,
  type JobView,
  TOOL_GROUP,
  type ToolCopy,
  type ToolId,
  type ToolView,
} from "../../contract/environment.ts";
import { CATALOG, type ToolDef, toolDef } from "../../env/catalog.ts";
import { expectChildEnv, setChildEnv } from "../../env/child-env.ts";
import { JobRunner } from "../../env/jobs.ts";
import {
  brewLatest,
  type Fetch,
  nodeLts,
  npmLatest,
} from "../../env/latest.ts";
import { planJobs, shellLine } from "../../env/plan.ts";
import {
  type Found,
  findCopies,
  type Places,
  prefixWritable,
  readVersion,
} from "../../env/scan.ts";
import {
  childEnvFrom,
  compareVersions,
  knownDirs,
  readShellEnv,
  splitPath,
} from "../../env/shell-env.ts";

/**
 * 「环境」（product.md 第 91 条，adr-018）：读主人的环境、找全每一份依赖、选用哪份、查新版、
 * 排安装和更新。不认识 HTTP，也不认识 Electron（打开「终端」由入口注入）。
 */

const DAY = 24 * 60 * 60_000;

interface Publisher {
  publish(type: "environment.changed", payload: unknown): unknown;
}

interface Store {
  read(): unknown;
  write(value: unknown): void;
}

export interface EnvironmentDeps {
  home: string;
  /** Deskmate 自己的工具目录（~/.deskmate/tools） */
  tools: string;
  /** app 包里自带的东西（打包版的 Resources） */
  resources?: string;
  store: Store;
  events: Publisher;
  fetch: Fetch;
  arch: string;
  shell: string;
  /** 在「终端」里打开一个 .command 文件 */
  openInTerminal(file: string): Promise<void>;
  readShell?: typeof readShellEnv;
  /** 测试换掉常见目录 */
  known?: string[];
  /** 起子进程的环境从哪个底子拼：默认本进程的 process.env（测试替身给空的，不带进本机的 PATH） */
  base?: NodeJS.ProcessEnv;
}

/** 一份，带上它是不是在 PATH 里 */
type Copy = Found & { onPath: boolean };

export class EnvironmentService {
  private env: Record<string, string> = {};
  private shellOk = false;
  private copies = new Map<ToolId, Copy[]>();
  private versions = new Map<string, string>();
  private latest = new Map<string, string>();
  private pins: Partial<Record<ToolId, string>> = {};
  private checkedAt: number | undefined;
  private checking = false;
  private daily: ReturnType<typeof setInterval> | undefined;
  private rescan: ReturnType<typeof setTimeout> | undefined;
  private readonly runner: JobRunner;
  private readonly d: EnvironmentDeps;

  constructor(d: EnvironmentDeps) {
    this.d = d;
    const raw = d.store.read();
    const pins = (raw as { pins?: unknown } | null)?.pins;
    if (typeof pins === "object" && pins !== null)
      for (const def of CATALOG) {
        const p = (pins as Record<string, unknown>)[def.id];
        if (typeof p === "string") this.pins[def.id] = p;
      }
    this.runner = new JobRunner(
      () => this.publish(),
      () => {
        // 一批里做完一项就重扫一次（攒一下，几项一起完只扫一回）
        if (this.rescan) clearTimeout(this.rescan);
        this.rescan = setTimeout(() => void this.refresh(false), 300);
      },
    );
  }

  /** 认来源比的是真实路径：目录本身也解开软链再比（/var → /private/var 这类） */
  private get places(): Places {
    const real = (p: string) => {
      try {
        return fs.realpathSync(p);
      } catch {
        return p;
      }
    };
    return {
      home: this.d.home,
      tools: real(this.d.tools),
      resources: this.d.resources ? real(this.d.resources) : undefined,
    };
  }

  /** 启动：先登记「环境在读」，读完放行等着起进程的；新版本之后在后台查，之后每天一次 */
  async start(): Promise<void> {
    expectChildEnv();
    await this.refresh(false);
    void this.checkLatest();
    this.daily = setInterval(() => void this.refresh(true), DAY);
    this.daily.unref?.();
  }

  stop(): void {
    if (this.daily) clearInterval(this.daily);
    if (this.rescan) clearTimeout(this.rescan);
  }

  /** 重读环境、重扫；latest 时顺带查新版本 */
  async refresh(latest: boolean): Promise<EnvironmentView> {
    this.checking = true;
    this.publish();
    try {
      const shell = await (this.d.readShell ?? readShellEnv)(this.d.shell);
      this.shellOk = Boolean(shell);
      this.env = childEnvFrom({
        base: this.d.base ?? process.env,
        shell,
        fallback: this.d.known ?? knownDirs(this.d.home),
        tail: [
          path.join(this.d.tools, "node", "bin"),
          path.join(this.d.tools, "npm", "bin"),
        ],
      });
      setChildEnv(this.env);
      await this.scan();
      if (latest) await this.checkLatest(false);
    } finally {
      this.checking = false;
      this.publish();
    }
    return this.view();
  }

  private async scan(): Promise<void> {
    const pathDirs = splitPath(this.env.PATH);
    const onPath = new Set(pathDirs);
    const extra = this.d.resources
      ? [path.join(this.d.resources, "media-control", "bin")]
      : [];
    const dirs = [
      ...pathDirs,
      ...(this.d.known ?? knownDirs(this.d.home)),
      ...extra,
    ];
    const next = new Map<ToolId, Copy[]>();
    for (const def of CATALOG)
      next.set(
        def.id,
        findCopies(def.bin, dirs, this.places).map((f) => ({
          ...f,
          onPath: onPath.has(f.dir),
        })),
      );
    this.copies = next;
    const all = [...next.values()].flat();
    const got = await Promise.all(all.map((f) => readVersion(f, this.env)));
    this.versions = new Map();
    all.forEach((f, i) => {
      const v = got[i];
      if (v) this.versions.set(f.real, v);
    });
  }

  /** 查新版本：Homebrew 的一次问完，npm 包各查一次，自己装的 node 查版本表 */
  async checkLatest(publish = true): Promise<void> {
    const all = [...this.copies.values()].flat();
    const brew = this.active("brew");
    const formulae = new Set<string>();
    const casks = new Set<string>();
    const pkgs = new Set<string>();
    for (const f of all) {
      if (f.source === "brew" && f.formula)
        (f.cask ? casks : formulae).add(f.formula);
      if (f.pkg) pkgs.add(f.pkg);
    }
    const ownNode = all.some((f) => f.source === "deskmate" && !f.pkg);
    const [brewMap, npmList, lts] = await Promise.all([
      brew
        ? brewLatest(brew.real, this.env, [...formulae], [...casks])
        : new Map<string, string>(),
      Promise.all(
        [...pkgs].map(
          async (p) => [p, await npmLatest(this.d.fetch, p)] as const,
        ),
      ),
      ownNode ? nodeLts(this.d.fetch) : undefined,
    ]);
    const npm = new Map(
      npmList.filter((e): e is readonly [string, string] => Boolean(e[1])),
    );
    // 没查到（断网、源不通、brew 超时）和「已经是最新」要分开：没查到的那一份留着上次的结果，
    // 一份都没查到就不把「上次检查」记成现在。以前一律清空再记时间：离线时「有新版」全消失，界面还写着刚刚检查过
    const before = this.latest;
    this.latest = new Map();
    let asked = 0;
    let answered = 0;
    for (const f of all) {
      const now = this.versions.get(f.real);
      const kind =
        f.source === "brew" && f.formula
          ? "brew"
          : f.pkg
            ? "npm"
            : f.source === "deskmate"
              ? "node"
              : undefined;
      if (!kind) continue;
      asked += 1;
      const next =
        kind === "brew"
          ? brewMap.get(f.formula ?? "")
          : kind === "npm"
            ? npm.get(f.pkg ?? "")
            : lts?.version;
      if (next === undefined) {
        const kept = before.get(f.real);
        if (kept && now && compareVersions(kept, now) > 0)
          this.latest.set(f.real, kept);
        continue;
      }
      answered += 1;
      if (now && compareVersions(next, now) > 0)
        this.latest.set(f.real, next.replace(/^v/, ""));
    }
    if (asked === 0 || answered > 0) this.checkedAt = Date.now();
    if (publish) this.publish();
  }

  /**
   * 实际用的那份：固定的还在就用它，不然第一份。扫的时候 PATH 的目录排在前面，
   * 所以第一份就是终端里敲这个命令会用的那份；PATH 里没有才轮到常见目录里的
   */
  active(id: ToolId): Copy | undefined {
    const list = this.copies.get(id) ?? [];
    const pinned = this.pins[id];
    return (pinned && list.find((c) => c.real === pinned)) || list[0];
  }

  /**
   * 起一个命令用哪个文件、什么环境：表里认识的按选中那份（npm 装的把它那个前缀的 bin 放到 PATH 最前面，
   * 拿对 node）；不认识的在 PATH 里找第一份。找不到回 undefined。
   */
  resolve(
    bin: string,
  ): { file: string; env: Record<string, string> } | undefined {
    const def = CATALOG.find((d) => d.bin === bin);
    const copy = def ? this.active(def.id) : undefined;
    if (copy) {
      const head = [
        copy.dir,
        ...(copy.prefix ? [path.join(copy.prefix, "bin")] : []),
      ];
      return {
        file: copy.path,
        env: { ...this.env, PATH: [...head, this.env.PATH].join(":") },
      };
    }
    for (const dir of splitPath(this.env.PATH)) {
      const file = path.join(dir, bin);
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return { file, env: this.env };
      } catch {
        // 下一个目录
      }
    }
    return undefined;
  }

  view(): EnvironmentView {
    return {
      tools: CATALOG.map((def) => this.toolView(def)),
      jobs: this.runner.views(),
      shell: { ok: this.shellOk, path: this.d.shell },
      ...(this.checkedAt ? { checkedAt: this.checkedAt } : {}),
      checking: this.checking,
    };
  }

  private toolView(def: ToolDef): ToolView {
    const list = this.copies.get(def.id) ?? [];
    const active = this.active(def.id);
    const pinned = this.pins[def.id];
    const brew = Boolean(this.active("brew"));
    const installable = def.methods.some(
      (m) =>
        m.kind === "private-node" ||
        m.kind === "npm" ||
        m.kind === "xcode" ||
        (m.kind === "brew" && brew),
    );
    const copies: ToolCopy[] = list.map((c) => {
      const version = this.versions.get(c.real);
      // 查新版时记下的；更新完重扫后版本追上了就不再标（不等下一次查）
      const found = this.latest.get(c.real);
      const latest =
        found && (!version || compareVersions(found, version) > 0)
          ? found
          : undefined;
      return {
        path: c.path,
        real: c.real,
        source: c.source,
        ...(c.prefix ? { prefix: c.prefix } : {}),
        ...(version ? { version } : {}),
        ...(latest ? { latest } : {}),
        updatable:
          (c.source === "brew" && Boolean(c.formula)) ||
          c.source === "deskmate" ||
          (c.source === "npm" &&
            Boolean(c.prefix) &&
            prefixWritable(c.prefix ?? "")),
        removable: c.source === "deskmate",
        onPath: c.onPath,
      };
    });
    return {
      id: def.id,
      group: TOOL_GROUP[def.id],
      bin: def.bin,
      copies,
      ...(pinned ? { pinned } : {}),
      pinnedMissing: Boolean(pinned && !list.some((c) => c.real === pinned)),
      ...(active ? { active: active.real } : {}),
      needs: def.needs ?? [],
      installable,
      link: def.link,
      terminal: def.methods.some((m) => m.kind === "terminal"),
      ...(def.login
        ? {
            login: def.login.check(this.env, this.d.home)
              ? ("in" as const)
              : ("out" as const),
          }
        : {}),
    };
  }

  updateChoice(tool: ToolId, real: string | null): EnvironmentView {
    if (real === null) delete this.pins[tool];
    else {
      if (!(this.copies.get(tool) ?? []).some((c) => c.real === real))
        throw new ApiError(ERRORS.envNoCopy, { tool });
      this.pins[tool] = real;
    }
    this.d.store.write({ pins: this.pins });
    this.publish();
    return this.view();
  }

  private plan(requests: readonly JobRequest[]) {
    const specs = planJobs(requests, {
      tools: this.d.tools,
      arch: this.d.arch,
      fetch: this.d.fetch,
      env: this.env,
      active: (id) => this.active(id),
      copies: (id) => this.copies.get(id) ?? [],
    });
    if (specs.length === 0) throw new ApiError(ERRORS.envNothingToRun);
    return specs;
  }

  /** 只算命令给主人看，不跑 */
  planJobs(requests: readonly JobRequest[]): JobView[] {
    return this.plan(requests).map((s) => ({
      id: s.id,
      tool: s.tool,
      action: s.action,
      command: s.command,
      state: "queued" as const,
      log: "",
      after: s.after,
    }));
  }

  runJobs(requests: readonly JobRequest[]): EnvironmentView {
    this.runner.start(this.plan(requests));
    return this.view();
  }

  cancelJob(id: string): EnvironmentView {
    this.runner.cancel(id);
    return this.view();
  }

  /** 要主人自己在终端里跑的：装 Homebrew、codex 登录。命令只从表里取，不收界面给的 */
  async openTerminal(
    tool: ToolId,
    action: "install" | "login",
  ): Promise<EnvironmentView> {
    const def = toolDef(tool);
    let line: string | undefined;
    if (action === "install") {
      const m = def.methods.find((x) => x.kind === "terminal");
      line = m?.kind === "terminal" ? m.command : undefined;
    } else if (def.login) {
      const copy = this.resolve(def.bin);
      if (copy)
        line = `export PATH=${shellLine(copy.env.PATH ?? "", [])}\n${shellLine(copy.file, def.login.args)}`;
    }
    if (!line) throw new ApiError(ERRORS.envNothingToRun);
    const dir = path.join(this.d.tools, ".terminal");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${tool}-${action}.command`);
    fs.writeFileSync(file, `#!/bin/bash\n${line}\n`, { mode: 0o700 });
    fs.chmodSync(file, 0o700);
    await this.d.openInTerminal(file);
    return this.view();
  }

  /** 卸掉 Deskmate 自己装的那份：node 整个目录；npm 包删包目录和指向它的命令 */
  async deleteTool(tool: ToolId): Promise<EnvironmentView> {
    const own = (this.copies.get(tool) ?? []).find(
      (c) => c.source === "deskmate",
    );
    if (!own) throw new ApiError(ERRORS.envNotRemovable, { tool });
    if (own.prefix && own.pkg) {
      const pkgDir = path.join(own.prefix, "lib", "node_modules", own.pkg);
      const bin = path.join(own.prefix, "bin");
      for (const name of fs.existsSync(bin) ? fs.readdirSync(bin) : []) {
        const link = path.join(bin, name);
        try {
          if (fs.realpathSync(link).startsWith(`${pkgDir}/`))
            fs.rmSync(link, { force: true });
        } catch {
          fs.rmSync(link, { force: true });
        }
      }
      fs.rmSync(pkgDir, { recursive: true, force: true });
      // @scope/pkg 删完 scope 目录空了也拿掉
      const scope = path.dirname(pkgDir);
      if (
        own.pkg.startsWith("@") &&
        fs.existsSync(scope) &&
        fs.readdirSync(scope).length === 0
      )
        fs.rmdirSync(scope);
    } else if (tool === "node") {
      fs.rmSync(path.join(this.d.tools, "node"), {
        recursive: true,
        force: true,
      });
    }
    return this.refresh(false);
  }

  private publish(): void {
    this.d.events.publish("environment.changed", this.view());
  }
}

/** 入口用：在「终端」里打开一个 .command 文件 */
export function openWithTerminal(file: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/open", ["-a", "Terminal", file], (err) =>
      err ? reject(err) : resolve(),
    );
  });
}
