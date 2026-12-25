import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { childEnv } from "../../env/child-env.ts";
import { runGit } from "../../worktree/git-run.ts";

/**
 * 活单要碰系统的几样（adr-036 §8.3、§8.5、§9.2、§10.1）：进程树、工作区的 git 现状、主仓库的分支快照、
 * 跑一条命令。只做这几个具体操作；活单那一层不直接拼命令。
 */

// —— 进程 ——

export interface Proc {
  pid: number;
  ppid: number;
  cpu: number;
  rssKb: number;
  /** 起了多少秒 */
  ageS: number;
  cmd: string;
}

/** ps 的 etime（[[dd-]hh:]mm:ss）→ 秒 */
export function etimeS(raw: string): number {
  const [d, rest] = raw.includes("-") ? raw.split("-") : ["0", raw];
  const parts = (rest ?? "").split(":").map(Number);
  while (parts.length < 3) parts.unshift(0);
  const [h = 0, m = 0, s = 0] = parts;
  return Number(d) * 86400 + h * 3600 + m * 60 + s;
}

export function listProcs(): Promise<Proc[]> {
  return new Promise((resolve) => {
    execFile(
      "ps",
      ["-axo", "pid=,ppid=,pcpu=,rss=,etime=,command="],
      { maxBuffer: 16 * 1024 * 1024, timeout: 10_000 },
      (_err, stdout) => {
        const out: Proc[] = [];
        for (const raw of String(stdout ?? "").split("\n")) {
          const m = raw.match(
            /^\s*(\d+)\s+(\d+)\s+([\d.]+)\s+(\d+)\s+([\d:-]+)\s+(.*)$/,
          );
          if (m)
            out.push({
              pid: Number(m[1]),
              ppid: Number(m[2]),
              cpu: Number(m[3]),
              rssKb: Number(m[4]),
              ageS: etimeS(m[5] ?? ""),
              cmd: (m[6] ?? "").slice(0, 300),
            });
        }
        resolve(out);
      },
    );
  });
}

/** root 名下的全部子孙（不含 root） */
export function descendants(procs: Proc[], root: number): Proc[] {
  const kids = new Map<number, Proc[]>();
  for (const p of procs) {
    const list = kids.get(p.ppid) ?? [];
    list.push(p);
    kids.set(p.ppid, list);
  }
  const out: Proc[] = [];
  const walk = (pid: number, depth: number) => {
    if (depth > 30) return;
    for (const k of kids.get(pid) ?? []) {
      out.push(k);
      walk(k.pid, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

/** 这些进程是 agent 自己常驻的部件（Deskmate 的 MCP 桥之类），停一轮时不杀 */
const KEEP =
  /mcp-bridge|node_repl|codex-darwin|codex-linux|\/codex(\s|$)|antigravity acp/;

/**
 * 停一轮时收它这一轮起的进程（§8.3）：agent 名下、这一轮开始之后才起的、还活着的都杀掉；
 * agent 自己常驻的部件不动。按起的时间认，不按「这一轮开始时拍的快照」：快照要等第一条工具调用，
 * 那时命令可能已经起了（实测漏杀过）。回每个处理过的进程和怎么处理的
 */
export async function killNew(
  root: number,
  sinceMs: number,
): Promise<{ pid: number; cmd: string; action: string }[]> {
  const now = Date.now();
  const all = descendants(await listProcs(), root);
  const out: { pid: number; cmd: string; action: string }[] = [];
  for (const p of all) {
    // etime 只到秒：留 2 秒余量
    if (now - p.ageS * 1000 < sinceMs - 2000 || KEEP.test(p.cmd)) continue;
    try {
      process.kill(p.pid, "SIGTERM");
      out.push({ pid: p.pid, cmd: p.cmd, action: "killed" });
    } catch {
      out.push({ pid: p.pid, cmd: p.cmd, action: "gone" });
    }
  }
  if (out.some((x) => x.action === "killed"))
    setTimeout(() => {
      for (const x of out)
        try {
          process.kill(x.pid, "SIGKILL");
        } catch {
          // 已经退了
        }
    }, 2000).unref();
  return out;
}

// —— 负载 ——

let memCache: { at: number; pct: number } | undefined;

/**
 * 可用内存的百分比。macOS 上 os.freemem 只算完全空着的页，常年只有几个百分点；
 * 和 resmon.py 一样按 vm_stat 把空闲、不活跃、预读、可清掉的都算上。10 秒内用上次的
 */
function freePct(): number {
  if (memCache && Date.now() - memCache.at < 10_000) return memCache.pct;
  let pct = (os.freemem() / Math.max(1, os.totalmem())) * 100;
  if (process.platform === "darwin")
    try {
      const out = execFileSync("vm_stat", { encoding: "utf8", timeout: 2000 });
      const page = (k: string) =>
        Number(new RegExp(`${k}:\\s+(\\d+)`).exec(out)?.[1] ?? 0);
      const free =
        page("Pages free") +
        page("Pages inactive") +
        page("Pages speculative") +
        page("Pages purgeable");
      const total =
        free +
        page("Pages active") +
        page("Pages wired down") +
        page("Pages occupied by compressor");
      if (total > 0) pct = (free / total) * 100;
    } catch {
      // 读不到就用 os.freemem 的
    }
  memCache = { at: Date.now(), pct };
  return pct;
}

export function machine(): { load1: number; cores: number; freePct: number } {
  return {
    load1: os.loadavg()[0] ?? 0,
    cores: os.cpus().length || 1,
    freePct: freePct(),
  };
}

// —— git ——

const q = async (cwd: string, args: string[], timeoutMs = 15_000) => {
  try {
    return (await runGit("query", args, { cwd, timeoutMs })).stdout
      .toString("utf8")
      .trim();
  } catch {
    return undefined;
  }
};
const w = async (cwd: string, args: string[]) => {
  try {
    await runGit("write", args, { cwd });
    return true;
  } catch {
    return false;
  }
};

export const headOf = (dir: string) => q(dir, ["rev-parse", "HEAD"]);

export interface Observed {
  head?: string;
  commits: { sha: string; subject: string; files: string[] }[];
  uncommitted: string[];
  untracked: string[];
  diffstat?: string;
}

/** 工作区现在的样子：从 base 起的提交（带改的文件）、没提交的、没跟踪的、总的改动量 */
export async function observe(dir: string, base?: string): Promise<Observed> {
  const [head, log, status, stat] = await Promise.all([
    headOf(dir),
    base
      ? q(dir, ["log", "--format=%x1e%h%x09%s", "--name-only", `${base}..HEAD`])
      : Promise.resolve(""),
    q(dir, ["status", "--porcelain"]),
    base ? q(dir, ["diff", "--shortstat", base]) : Promise.resolve(""),
  ]);
  const commits = (log ?? "")
    .split("\x1e")
    .map((c) => c.trim())
    .filter(Boolean)
    .slice(0, 50)
    .map((c) => {
      const [first = "", ...files] = c.split("\n");
      const [sha = "", subject = ""] = first.split("\t");
      return { sha, subject, files: files.filter(Boolean).slice(0, 50) };
    });
  const lines = (status ?? "").split("\n").filter(Boolean);
  return {
    ...(head ? { head } : {}),
    commits,
    uncommitted: lines
      .filter((l) => !l.startsWith("??"))
      .map((l) => l.slice(3))
      .slice(0, 200),
    untracked: lines
      .filter((l) => l.startsWith("??"))
      .map((l) => l.slice(3))
      .slice(0, 200),
    ...(stat ? { diffstat: stat } : {}),
  };
}

/** Deskmate 替它提交（commit: system）：有改动才提交 */
export async function commitAll(
  dir: string,
  message: string,
): Promise<string | undefined> {
  const status = await q(dir, ["status", "--porcelain"]);
  if (!status) return undefined;
  if (!(await w(dir, ["add", "-A"]))) return undefined;
  if (
    !(await w(dir, [
      "-c",
      "user.name=Deskmate",
      "-c",
      "user.email=deskmate@localhost",
      "commit",
      "-q",
      "-m",
      message.slice(0, 2000),
    ]))
  )
    return undefined;
  return headOf(dir);
}

/** 主仓库的分支快照：分支名 → 提交；查越界用（§9.2 事后查） */
export async function refsOf(repo: string): Promise<Record<string, string>> {
  const out = await q(repo, [
    "for-each-ref",
    "--format=%(refname:short) %(objectname)",
    "refs/heads",
  ]);
  const refs: Record<string, string> = {};
  for (const l of (out ?? "").split("\n")) {
    const [name, sha] = l.split(" ");
    if (name && sha) refs[name] = sha;
  }
  return refs;
}

/** 开 / 锁 / 解锁 / 收活单的工作区（§9.2：没关之前上锁，手滑删不掉） */
export async function addWorktree(
  repo: string,
  dir: string,
  branch: string,
): Promise<string | undefined> {
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const base = await headOf(repo);
  if (!base) return undefined;
  if (!(await w(repo, ["worktree", "add", "-b", branch, dir, base])))
    return undefined;
  return base;
}

export const lockWorktree = (repo: string, dir: string, reason: string) =>
  w(repo, ["worktree", "lock", "--reason", reason, dir]);
export const unlockWorktree = (repo: string, dir: string) =>
  w(repo, ["worktree", "unlock", dir]);

/** 基线跑检查用：在 base 上开一个临时的、不带分支的工作区 */
export async function withBaseTree<T>(
  repo: string,
  base: string,
  dir: string,
  fn: (dir: string) => Promise<T>,
): Promise<T | undefined> {
  if (!(await w(repo, ["worktree", "add", "--detach", dir, base])))
    return undefined;
  try {
    return await fn(dir);
  } finally {
    await w(repo, ["worktree", "remove", "--force", dir]);
  }
}

export async function isRepo(dir: string): Promise<boolean> {
  return (await q(dir, ["rev-parse", "--is-inside-work-tree"])) === "true";
}

// —— 命令 ——

export interface Ran {
  exit: number;
  tail: string;
  ms: number;
}

/** 内存里只留输出的最后这么多 */
const TAIL_KEEP = 3000;

/**
 * 用主人的 shell 跑一条命令：有时限，输出只留尾巴（验收、收尾命令）。
 * - 环境默认是主人 shell 的那一份（和 agent 进程同一份）：app 自己的环境里 PATH 只有系统那几段，make、pnpm 这些找不到，
 *   验收就全是 127，配上基线对比还会被当成「本来就失败」；
 * - 自己成一个进程组，超时杀整组：只杀 shell 的话，a && b 里的孙进程还攥着管道，要等它们自己退才算完；
 * - 不接输入：等确认的命令当场拿到文件结束，不会挂到超时；
 * - 输出再多也只是尾巴被留下，不会因为话多被说成超时。
 */
export function runShell(
  cwd: string,
  command: string,
  timeoutMs: number,
  env: NodeJS.ProcessEnv = childEnv(),
): Promise<Ran> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let tail = "";
    let timedOut = false;
    let settled = false;
    const finish = (exit: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        exit,
        tail: `${tail.trim()}${timedOut ? "\n(timed out)" : ""}`,
        ms: Date.now() - t0,
      });
    };
    const keep = (chunk: Buffer) => {
      tail = (tail + chunk.toString("utf8")).slice(-TAIL_KEEP);
    };
    const child = spawn(env.SHELL || "/bin/sh", ["-c", command], {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const killGroup = () => {
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup();
      // 整组杀了管道就关了；万一没关，也不再等
      setTimeout(() => finish(124), 500).unref?.();
    }, timeoutMs);
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    child.on("error", (err) => {
      tail = String(err.message);
      finish(127);
    });
    child.on("close", (code) => finish(timedOut ? 124 : (code ?? 1)));
  });
}

/** 等一个本机端口能连上（常驻服务起好了没有） */
export async function waitPort(port: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = net.connect({ port, host: "127.0.0.1" });
      s.once("connect", () => {
        s.destroy();
        resolve(true);
      });
      s.once("error", () => resolve(false));
      s.setTimeout(1000, () => {
        s.destroy();
        resolve(false);
      });
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** 报告里引的路径和「文件:行号」核一遍在不在（§10.1 refs） */
export function checkRefs(
  dir: string,
  text: string,
): { ref: string; exists: boolean }[] {
  const out: { ref: string; exists: boolean }[] = [];
  const seen = new Set<string>();
  const re =
    /(?:^|[\s`'"(])((?:\.{0,2}\/)?[\w.@-]+(?:\/[\w.@-]+)+\/?|[\w-]+\.[a-z]{1,6})(?::(\d+))?/g;
  for (const m of text.matchAll(re)) {
    const file = m[1] ?? "";
    const lineNo = m[2] ? Number(m[2]) : undefined;
    if (!file || /^https?:/.test(file) || file.length > 300) continue;
    const ref = lineNo ? `${file}:${lineNo}` : file;
    if (seen.has(ref)) continue;
    seen.add(ref);
    const full = path.isAbsolute(file) ? file : path.join(dir, file);
    let exists = false;
    try {
      const st = fs.statSync(full);
      exists = true;
      if (lineNo && st.isFile())
        exists = fs.readFileSync(full, "utf8").split("\n").length >= lineNo;
    } catch {
      exists = false;
    }
    // 只认像文件路径的：真的存在、带行号、或者有斜杠且最后一段带扩展名（n/a、and/or 这类不算）
    const last = file.replace(/\/$/, "").split("/").pop() ?? "";
    if (
      exists ||
      lineNo ||
      (file.includes("/") && /\.[a-z0-9]{1,8}$/i.test(last))
    )
      out.push({ ref, exists });
    if (out.length >= 60) break;
  }
  return out;
}
