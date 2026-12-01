import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * 读系统的正在播放：经第三方的 media-control（ungive/media-control，BSD-3）调私有的 MediaRemote
 * （docs/adr-011-读正在播放.md）。它是一段 perl 脚本加一个 framework，靠系统自带的 /usr/bin/perl 加载，
 * macOS 15.4 起私有接口只回应 Apple 自己的程序，所以只能这样借道。我们自己不写原生代码。
 */

export interface MediaTool {
  /** 常驻的推送：每来一份就交出 payload；进程退了调 onExit。返回停止的函数 */
  stream(
    onPayload: (raw: unknown) => void,
    onExit: (reason: string) => void,
  ): () => void;
  /** 读一次，带封面 */
  get(): Promise<unknown>;
  /** 发一个控制命令（play、next-track、seek 12.5 ……） */
  send(args: string[]): Promise<void>;
}

/**
 * 找 media-control：环境变量指定的 → 打进 app 包里的 → Homebrew 装的。
 * 从访达打开的 app 拿不到终端的 PATH，所以 Homebrew 的两个位置写死。都没有就回 undefined，正在播放不可用，app 照常能用。
 */
export function findMediaControl(
  env: NodeJS.ProcessEnv,
  resourcesPath: string | undefined,
): string | undefined {
  const candidates = [
    env.DESKMATE_MEDIA_CONTROL,
    resourcesPath
      ? path.join(resourcesPath, "media-control", "bin", "media-control")
      : undefined,
    "/opt/homebrew/bin/media-control",
    "/usr/local/bin/media-control",
  ];
  for (const c of candidates) {
    if (!c) continue;
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {
      // 这个位置没有：看下一个
    }
  }
  return undefined;
}

/** 一行一份 JSON：{"type":"data","diff":false,"payload":{…}}，别的行丢掉 */
export function parseStreamLine(line: string): unknown {
  try {
    const r = JSON.parse(line) as Record<string, unknown> | null;
    return r && r.type === "data" && typeof r.payload === "object"
      ? r.payload
      : undefined;
  } catch {
    return undefined;
  }
}

/** 读一次最多等多久：正常几十毫秒，带封面几百毫秒 */
const GET_TIMEOUT_MS = 10_000;

export function mediaControlTool(bin: string): MediaTool {
  return {
    stream(onPayload, onExit) {
      // --no-diff 每次给整份，省得自己拼；--micros 给出时间戳，收的一端自己往后推算，不用一直轮询；
      // 封面几百 KB，不跟着每份推，换歌时单独 get
      const child = spawn(
        bin,
        ["stream", "--no-diff", "--micros", "--no-artwork", "--debounce=100"],
        {
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let buf = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        buf += chunk;
        let i = buf.indexOf("\n");
        while (i >= 0) {
          const payload = parseStreamLine(buf.slice(0, i));
          buf = buf.slice(i + 1);
          if (payload !== undefined) onPayload(payload);
          i = buf.indexOf("\n");
        }
      });
      let err = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (c: string) => {
        err = (err + c).slice(-500);
      });
      let stopped = false;
      // error 和 exit 可能都来：只报第一次，免得重起两遍
      const exited = (reason: string): void => {
        if (stopped) return;
        stopped = true;
        onExit(reason);
      };
      child.on("exit", (code, signal) =>
        exited(`exit ${code ?? signal}: ${err.trim()}`),
      );
      child.on("error", (e) => exited(e.message));
      return () => {
        stopped = true;
        child.kill();
      };
    },
    get() {
      return new Promise((resolve, reject) => {
        execFile(
          bin,
          ["get", "--micros"],
          { timeout: GET_TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 },
          (e, out) => {
            if (e) return reject(e);
            try {
              resolve(JSON.parse(out) as unknown);
            } catch (parseErr) {
              reject(parseErr);
            }
          },
        );
      });
    },
    send(args) {
      return new Promise((resolve, reject) => {
        execFile(bin, args, { timeout: GET_TIMEOUT_MS }, (e) =>
          e ? reject(e) : resolve(),
        );
      });
    },
  };
}
