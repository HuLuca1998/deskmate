import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * 读主人的完整环境（adr-018 §1）：起 `$SHELL -ilc`，和打开终端时一样会读 `.zshrc`，
 * 让它在一对标记之间打出 `env -0`。`.zshrc` 往 stdout 打的别的字落在标记外面，不影响。
 */

const MARK = "__DESKMATE_ENV_5c1e__";
/** shell 自己的变量：子进程不该继承这些 */
const DROP = new Set(["PWD", "OLDPWD", "SHLVL", "_", "DESKMATE_READING_ENV"]);

/**
 * app 自己被 npm 起时（开发态 `npm run start`）带着的 npm_* 变量：nvm 见到 npm_config_prefix 就不肯启用，
 * PATH 里就没有 nvm 的目录。读 shell 和给子进程的环境里都不带它们
 */
export function withoutNpmVars(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env))
    if (v !== undefined && !k.toLowerCase().startsWith("npm_")) out[k] = v;
  return out;
}

export function shellCommand(): string {
  return `printf '%s' '${MARK}'; /usr/bin/env -0; printf '%s' '${MARK}'`;
}

/** 从 shell 的输出里取出标记之间的那段，按 NUL 拆成变量表；没有完整的一对标记就当没读到 */
export function parseEnvBlock(out: string): Record<string, string> | undefined {
  const start = out.indexOf(MARK);
  const end = out.lastIndexOf(MARK);
  if (start < 0 || end <= start) return undefined;
  const env: Record<string, string> = {};
  for (const entry of out.slice(start + MARK.length, end).split("\0")) {
    const eq = entry.indexOf("=");
    if (eq <= 0) continue;
    const key = entry.slice(0, eq);
    if (!DROP.has(key)) env[key] = entry.slice(eq + 1);
  }
  return env.PATH ? env : undefined;
}

/** 起主人的 shell 读一次；超时、出错、读不出 PATH 都回 undefined（由调用方兜底） */
export function readShellEnv(
  shell: string,
  timeoutMs = 10_000,
): Promise<Record<string, string> | undefined> {
  return new Promise((resolve) => {
    let out = "";
    let done = false;
    const finish = (env: Record<string, string> | undefined) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(env);
    };
    const proc = spawn(shell, ["-ilc", shellCommand()], {
      env: {
        ...withoutNpmVars(process.env),
        DESKMATE_READING_ENV: "1",
        // oh-my-zsh 的 tmux 插件会在交互 shell 里自动起 tmux，读环境时不要
        ZSH_TMUX_AUTOSTART: "false",
      },
      stdio: ["ignore", "pipe", "ignore"],
      detached: true,
    });
    const timer = setTimeout(() => {
      try {
        if (proc.pid) process.kill(-proc.pid, "SIGKILL");
      } catch {
        // 已经退出
      }
      finish(undefined);
    }, timeoutMs);
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk: string) => {
      out += chunk;
      if (out.length > 4_000_000) out = "";
    });
    proc.on("error", () => finish(undefined));
    proc.on("close", () => finish(parseEnvBlock(out)));
  });
}

/** 版本号比大小：按数字段逐段比，「v」前缀和非数字的尾巴不算 */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .replace(/^v/, "")
      .split(/[.\-+]/)
      .map((x) => Number.parseInt(x, 10))
      .map((n) => (Number.isFinite(n) ? n : 0));
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** 一个目录下按版本从新到旧排的子目录（nvm、fnm 的每一版 node） */
function versionsIn(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((n) => /^v?\d/.test(n))
      .sort((a, b) => compareVersions(b, a));
  } catch {
    return [];
  }
}

/**
 * 常见的装法会把命令放在哪些目录（adr-018 §1）：读不到 shell 时兜底，扫描时也用来找 PATH 以外的那几份。
 * nvm、fnm 每一版都列出来，新的在前。
 */
export function knownDirs(home: string): string[] {
  const nvm = path.join(home, ".nvm", "versions", "node");
  const fnm = path.join(
    home,
    "Library",
    "Application Support",
    "fnm",
    "node-versions",
  );
  return [
    "/opt/homebrew/bin",
    "/opt/homebrew/sbin",
    "/usr/local/bin",
    path.join(home, ".local", "bin"),
    path.join(home, ".volta", "bin"),
    path.join(home, ".bun", "bin"),
    path.join(home, ".cargo", "bin"),
    path.join(home, ".asdf", "shims"),
    path.join(home, ".local", "share", "mise", "shims"),
    path.join(home, "Library", "pnpm"),
    ...versionsIn(nvm).map((v) => path.join(nvm, v, "bin")),
    ...versionsIn(fnm).map((v) => path.join(fnm, v, "installation", "bin")),
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
  ];
}

/** 拼 PATH：去重、去空，保持先后 */
export function joinPath(...lists: readonly (readonly string[])[]): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists)
    for (const dir of list)
      if (dir && !seen.has(dir)) {
        seen.add(dir);
        out.push(dir);
      }
  return out.join(":");
}

export const splitPath = (p: string | undefined): string[] =>
  (p ?? "").split(":").filter(Boolean);

/**
 * 子进程用的环境：读到了 shell 就用它的变量盖在 app 自己的上面，PATH 用 shell 的；
 * 没读到就用 app 的 PATH 加常见目录兜底。Deskmate 自己的工具目录总排最后：主人自己装了的优先。
 */
export function childEnvFrom(opts: {
  base: NodeJS.ProcessEnv;
  shell: Record<string, string> | undefined;
  fallback: readonly string[];
  tail: readonly string[];
}): Record<string, string> {
  const env = withoutNpmVars(opts.base);
  if (opts.shell) Object.assign(env, opts.shell);
  const head = opts.shell
    ? splitPath(opts.shell.PATH)
    : [...splitPath(opts.base.PATH), ...opts.fallback];
  env.PATH = joinPath(head, opts.tail);
  return env;
}
