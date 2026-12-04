import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

/**
 * 起一个 ACP agent 进程（adr-017 §2）：经主人的登录 shell 起（和 MCP 下游一样），
 * 程序坞打开的 app 也找得到 Homebrew、nvm 装的命令。测试、自查换成进程内的假 agent（acp.agent()）。
 */

/** 怎么起：命令和参数（各家 agent 的适配文件给，agents/） */
export interface Command {
  command: string;
  args: readonly string[];
}

const STDERR_KEEP = 4000;

/** 起好的一个 agent：ACP 流（或进程内的假 agent）、怎么杀、退出时告诉谁 */
export interface Transport {
  target: acp.Stream | acp.AgentApp;
  kill(): void;
  onExit(cb: (detail: string) => void): void;
}

export type Launch = (spec: Command, cwd: string) => Transport;

const loginShell = () => process.env.SHELL || "/bin/zsh";

/** 真起进程：stdout 走 ACP，stderr 留最后一截，出错时给主人看 */
export const launchProcess: Launch = (spec, cwd) => {
  const proc = spawn(
    loginShell(),
    ["-lc", 'exec "$0" "$@"', spec.command, ...spec.args],
    { cwd, env: process.env, stdio: ["pipe", "pipe", "pipe"] },
  );
  let stderr = "";
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (c: string) => {
    stderr = (stderr + c).slice(-STDERR_KEEP);
  });
  const exits: ((detail: string) => void)[] = [];
  let gone = false;
  const done = (reason: string) => {
    if (gone) return;
    gone = true;
    const detail = stderr.trim().split("\n").slice(-4).join("\n") || reason;
    for (const cb of exits) cb(detail);
  };
  proc.on("error", (err) => done(err.message));
  proc.on("exit", (code, signal) => done(`exit ${code ?? signal ?? ""}`));
  return {
    target: acp.ndJsonStream(
      Writable.toWeb(proc.stdin) as WritableStream<Uint8Array>,
      Readable.toWeb(proc.stdout) as ReadableStream<Uint8Array>,
    ),
    kill: () => {
      if (!gone) proc.kill();
    },
    onExit: (cb) => exits.push(cb),
  };
};

/** 主人的登录 shell 里有没有这个命令 */
export function isInstalled(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const proc = spawn(loginShell(), ["-lc", 'command -v "$0"', command], {
      stdio: "ignore",
    });
    const timer = setTimeout(() => {
      proc.kill();
      resolve(false);
    }, 8000);
    proc.on("error", () => resolve(false));
    proc.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0);
    });
  });
}
