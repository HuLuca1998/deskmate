import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import type * as acp from "@agentclientprotocol/sdk";
import type { Supervisor } from "../../supervisor/supervisor.ts";
import { acp as loadedAcp } from "./sdk.ts";

/**
 * 起一个 ACP agent 进程：命令用「环境」里选中的那份、环境用启动时读到的主人的完整环境（adr-018 §1、§3），
 * 直接起，不包 shell。测试、自查换成进程内的假 agent（acp.agent()）。
 */

/** 怎么起：命令和参数（各家 agent 的适配文件给，agents/）；env 是这一次要多带的环境变量，盖在主人的环境上 */
export interface Command {
  command: string;
  args: readonly string[];
  env?: Readonly<Record<string, string>>;
}

const STDERR_KEEP = 4000;

/** 起好的一个 agent：ACP 流（或进程内的假 agent）、怎么杀、退出时告诉谁 */
export interface Transport {
  target: acp.Stream | acp.AgentApp;
  kill(): void;
  onExit(cb: (detail: string) => void): void;
  /** 真进程的进程号（进程内的假 agent 没有） */
  pid?: number;
}

export type Launch = (spec: Command, cwd: string) => Transport;

/**
 * 「环境」里记着的那份命令已经不在了（终端里卸了、nvm 换了版本、brew 升级挪了目录）。
 * 照常去起的话 spawn 只报一句带旧路径的 ENOENT，主人看不出是「命令没了，去环境里重新装」
 */
export class CommandMissing extends Error {
  readonly command: string;
  constructor(command: string, file: string) {
    super(`${command} is no longer at ${file}`);
    this.command = command;
  }
}

/** 命令找哪个文件、用什么环境（环境服务给）；找不到回 undefined */
export type Resolve = (
  bin: string,
) => { file: string; env: Record<string, string> } | undefined;

/** 真起进程：stdout 走 ACP，stderr 留最后一截，出错时给主人看 */
export const processLauncher =
  (resolve: Resolve, supervisor?: Supervisor): Launch =>
  (spec, cwd) => {
    const found = resolve(spec.command);
    const command = found?.file ?? spec.command;
    if (path.isAbsolute(command) && !fs.existsSync(command))
      throw new CommandMissing(spec.command, command);
    const env = { ...(found?.env ?? process.env), ...spec.env };
    const child = supervisor?.spawn({
      key: `agent:${spec.command}:${randomBytes(3).toString("hex")}`,
      kind: "agent",
      command,
      args: spec.args,
      env: Object.fromEntries(
        Object.entries(env).filter(
          (entry): entry is [string, string] => entry[1] !== undefined,
        ),
      ),
      cwd,
    });
    const proc =
      child?.proc ??
      spawn(command, spec.args, {
        cwd,
        env,
        stdio: ["pipe", "pipe", "pipe"],
      });
    if (!proc.stdin || !proc.stdout || !proc.stderr)
      throw new Error("ACP process requires piped stdio");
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
      // 调这个 launcher 的地方先 await loadAcp()（live.ts、catalog.ts）
      target: loadedAcp().ndJsonStream(
        Writable.toWeb(proc.stdin) as WritableStream<Uint8Array>,
        Readable.toWeb(proc.stdout) as ReadableStream<Uint8Array>,
      ),
      kill: () => {
        if (child) void child.stop();
        else if (!gone) proc.kill();
      },
      onExit: (cb) => exits.push(cb),
      ...(proc.pid ? { pid: proc.pid } : {}),
    };
  };
