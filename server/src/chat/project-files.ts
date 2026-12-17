import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import {
  type FileHit,
  type FileRef,
  findRefs,
  MAX_REFS,
  rankPaths,
  withFolders,
} from "../contract/chat/attachments.ts";

const run = promisify(execFile);

/** 列一次最多认多少个文件；走目录时最深几层 */
const MAX_FILES = 20_000;
const MAX_DEPTH = 8;
const CACHE_MS = 15_000;
const SKIP = new Set(["node_modules", ".git"]);

/**
 * @ 引用的文件列表（adr-031 §6）：Git 仓库用 ls-files（认 .gitignore），否则限深度、限条数地走目录。
 * 按目录缓存 15 秒；q 空着时 Git 里改过的文件排前面。
 */
export class ProjectFiles {
  private readonly cache = new Map<
    string,
    { at: number; all: Promise<{ hits: FileHit[]; changed: string[] }> }
  >();

  async search(cwd: string, q: string): Promise<FileHit[]> {
    const { hits, changed } = await this.load(cwd);
    if (q) return rankPaths(q, hits);
    const seen = new Set(changed);
    const top = hits.filter(
      (h) => !seen.has(h.path) && !h.path.replace(/\/$/, "").includes("/"),
    );
    return [...changed.map((p) => ({ path: p })), ...top].slice(0, 50);
  }

  /** 文字里的 @ 引用，只认工作目录里真有的、不跑出去的 */
  resolve(cwd: string, text: string): FileRef[] {
    const out: FileRef[] = [];
    const seen = new Set<string>();
    for (const { path: p } of findRefs(text)) {
      const rel = p.replace(/\/$/, "");
      if (seen.has(rel) || out.length >= MAX_REFS) continue;
      seen.add(rel);
      const abs = path.resolve(cwd, rel);
      const inside = path.relative(cwd, abs);
      if (!inside || inside.startsWith("..") || path.isAbsolute(inside))
        continue;
      const st = fs.statSync(abs, { throwIfNoEntry: false });
      if (st?.isDirectory()) out.push({ path: `${rel}/`, dir: true });
      else if (st?.isFile()) out.push({ path: rel });
    }
    return out;
  }

  private load(cwd: string) {
    const hit = this.cache.get(cwd);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.all;
    const all = list(cwd).catch(() => ({ hits: [], changed: [] }));
    this.cache.set(cwd, { at: Date.now(), all });
    return all;
  }
}

async function list(
  cwd: string,
): Promise<{ hits: FileHit[]; changed: string[] }> {
  const git = await gitFiles(cwd);
  if (git) return { hits: withFolders(git.files), changed: git.changed };
  return { hits: withFolders(walk(cwd)), changed: [] };
}

async function gitFiles(
  cwd: string,
): Promise<{ files: string[]; changed: string[] } | undefined> {
  try {
    const opts = { cwd, maxBuffer: 32 * 1024 * 1024, timeout: 5000 };
    const ls = await run(
      "git",
      ["ls-files", "-co", "--exclude-standard", "-z"],
      opts,
    );
    const files = [...new Set(ls.stdout.split("\0").filter(Boolean))].slice(
      0,
      MAX_FILES,
    );
    const st = await run(
      "git",
      ["status", "--porcelain", "-z", "--untracked-files=all"],
      opts,
    ).catch(() => ({
      stdout: "",
    }));
    const known = new Set(files);
    const changed = st.stdout
      .split("\0")
      .filter((l) => l.length > 3)
      .map((l) => l.slice(3))
      .filter((p) => known.has(p))
      .slice(0, 20);
    return { files, changed };
  } catch {
    return undefined;
  }
}

function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string, depth: number) => {
    if (depth > MAX_DEPTH || out.length >= MAX_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(root, dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (out.length >= MAX_FILES) return;
      if (e.name.startsWith(".") || SKIP.has(e.name)) continue;
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isDirectory()) visit(rel, depth + 1);
      else if (e.isFile()) out.push(rel);
    }
  };
  visit("", 0);
  return out;
}
