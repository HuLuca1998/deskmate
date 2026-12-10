import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import * as acp from "@agentclientprotocol/sdk";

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
}

export type Launch = (spec: Command, cwd: string) => Transport;

/** 命令找哪个文件、用什么环境（环境服务给）；找不到回 undefined */
export type Resolve = (
  bin: string,
) => { file: string; env: Record<string, string> } | undefined;

/** 真起进程：stdout 走 ACP，stderr 留最后一截，出错时给主人看 */
export const processLauncher =
  (resolve: Resolve): Launch =>
  (spec, cwd) => {
    const found = resolve(spec.command);
    const proc = spawn(found?.file ?? spec.command, [...spec.args], {
      cwd,
      env: { ...(found?.env ?? process.env), ...spec.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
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
