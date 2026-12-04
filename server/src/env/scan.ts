import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Source } from "../contract/environment.ts";

/**
 * 找全一个命令的每一份、认来源、读版本（adr-018 §2）。找只用 stat，不起进程；
 * 版本能从路径或 package.json 读出来的就不跑命令，读不出来才跑 `--version`。
 */

export interface Found {
  /** 在目录里看到的位置 */
  path: string;
  /** 解开软链的真实路径：同一份的身份 */
  real: string;
  dir: string;
  source: Source;
  /** npm 装的：前缀和包名 */
  prefix?: string;
  pkg?: string;
  /** Homebrew 装的：名字、是不是 cask */
  formula?: string;
  cask?: boolean;
  /** 从路径直接认出来的版本（Cellar/Caskroom 的那一段） */
  pathVersion?: string;
}

export interface Places {
  home: string;
  /** Deskmate 自己的工具目录 */
  tools: string;
  /** app 包里自带的东西放哪（开发态没有） */
  resources?: string;
}

const SYSTEM = [
  "/usr/bin/",
  "/bin/",
  "/usr/sbin/",
  "/sbin/",
  "/System/",
  "/Library/Developer/",
  "/Applications/Xcode",
];

/** 看真实路径认来源 */
export function classify(
  real: string,
  places: Places,
): Pick<
  Found,
  "source" | "prefix" | "pkg" | "formula" | "cask" | "pathVersion"
> {
  const npm = /^(.*)\/lib\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(real);
  const keg = /\/(Cellar|Caskroom)\/([^/]+)\/([^/]+)\//.exec(real);
  if (real.startsWith(`${places.tools}/`)) {
    return npm
      ? { source: "deskmate", prefix: npm[1], pkg: npm[2] }
      : { source: "deskmate" };
  }
  if (places.resources && real.startsWith(`${places.resources}/`))
    return { source: "app" };
  if (keg) {
    return {
      source: "brew",
      formula: keg[2],
      cask: keg[1] === "Caskroom",
      pathVersion: keg[3]?.split(",")[0],
    };
  }
  if (npm) return { source: "npm", prefix: npm[1], pkg: npm[2] };
  // Homebrew 自己：/opt/homebrew/bin/brew、/usr/local/Homebrew/bin/brew（它自己会更新自己）
  if (/^\/(opt\/homebrew|usr\/local\/Homebrew)\/bin\/brew$/.test(real))
    return { source: "brew" };
  if (real.includes("/.nvm/")) return { source: "nvm" };
  if (real.includes("/fnm/") || real.includes("/.fnm/"))
    return { source: "fnm" };
  if (real.includes("/.volta/")) return { source: "volta" };
  if (real.includes("/.asdf/")) return { source: "asdf" };
  if (real.includes("/mise/")) return { source: "mise" };
  if (SYSTEM.some((p) => real.startsWith(p))) return { source: "system" };
  return { source: "other" };
}

function executable(file: string): boolean {
  try {
    const st = fs.statSync(file);
    return st.isFile() && (st.mode & 0o111) !== 0;
  } catch {
    return false;
  }
}

/**
 * macOS 的 /usr/bin/git 只是个壳：没装命令行工具时一跑就弹安装框。
 * 没装命令行工具（也没有 Xcode）就当这份不存在，免得读版本时把框弹出来。
 */
export function devToolsPresent(): boolean {
  return (
    fs.existsSync("/Library/Developer/CommandLineTools/usr/bin/git") ||
    fs.existsSync("/Applications/Xcode.app/Contents/Developer/usr/bin/git")
  );
}

/** 按目录的先后找全 bin 的每一份，真实路径相同的只留第一次看到的 */
export function findCopies(
  bin: string,
  dirs: readonly string[],
  places: Places,
): Found[] {
  const seen = new Set<string>();
  const out: Found[] = [];
  for (const dir of dirs) {
    const file = path.join(dir, bin);
    if (!executable(file)) continue;
    if (
      bin === "git" &&
      (dir === "/usr/bin" || dir === "/bin") &&
      !devToolsPresent()
    )
      continue;
    let real: string;
    try {
      real = fs.realpathSync(file);
    } catch {
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    out.push({ path: file, real, dir, ...classify(real, places) });
  }
  return out;
}

/** 从一段输出里取第一个像版本号的 */
export function parseVersion(out: string): string | undefined {
  return /(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?)/.exec(out)?.[1];
}

/** npm 装的：读包自己的 package.json */
function packageVersion(f: Found): string | undefined {
  if (!f.prefix || !f.pkg) return undefined;
  try {
    const raw: unknown = JSON.parse(
      fs.readFileSync(
        path.join(f.prefix, "lib", "node_modules", f.pkg, "package.json"),
        "utf8",
      ),
    );
    const v = (raw as { version?: unknown } | null)?.version;
    return typeof v === "string" ? v : undefined;
  } catch {
    return undefined;
  }
}

/** 读一份的版本：路径、package.json 读得出就不跑；跑的话 5 秒超时 */
export function readVersion(
  f: Found,
  env: Record<string, string>,
): Promise<string | undefined> {
  const quick = f.pathVersion ?? packageVersion(f);
  if (quick) return Promise.resolve(quick);
  return new Promise((resolve) => {
    execFile(
      f.real,
      ["--version"],
      {
        env: { ...env, PATH: `${f.dir}:${env.PATH ?? ""}` },
        timeout: 5000,
        maxBuffer: 64 * 1024,
      },
      (_err, stdout, stderr) => resolve(parseVersion(`${stdout}\n${stderr}`)),
    );
  });
}

/** npm 装的那份能不能就地更新：前缀的 node_modules 主人自己能写（系统 node 的全局目录要 sudo，不给） */
export function prefixWritable(prefix: string): boolean {
  try {
    fs.accessSync(path.join(prefix, "lib", "node_modules"), fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}
