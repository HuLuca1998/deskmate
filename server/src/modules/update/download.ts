import fs from "node:fs";
import { ApiError, ERRORS } from "../../contract/api/errors.ts";

/**
 * 可续传的下载（docs/adr-006-版本与更新.md §1）：半成品落在磁盘上，断了按 Range 接着下。
 * 失败只看停滞——连续 stallMs 没有新字节才断开重连；只要还在动，再慢也让它下完。
 * 连续 maxRetries 次一点进展都没有才放弃；服务端明确拒绝（非 2xx）不重试。
 */

export interface DownloadOptions {
  stallMs: number;
  maxRetries: number;
  backoffMs: number;
  /** 暂停、放弃都靠它 */
  signal: AbortSignal;
  onProgress(downloaded: number, total: number): void;
  /** 断了、正在接着下（界面显示 update.progress.reconnecting） */
  onReconnect(why: string): void;
}

/** 服务端明确拒绝（404、403……），重试也没用 */
export class HttpStatusError extends ApiError {
  constructor(status: number) {
    super(ERRORS.updateDownload, { detail: `HTTP ${status}` });
  }
}

/** 连续 stallMs 没有新字节：看门狗掐断这一段 */
class StallError extends ApiError {
  constructor(seconds: number) {
    super(ERRORS.updateStalled, { seconds });
  }
}

/** 这一段没下好、下一轮接着下的情况；detail 只进日志和参数，不是给人看的句子 */
const retry = (detail: string) =>
  new ApiError(ERRORS.updateDownload, { detail });

/** 文件现在多大；还没有就是 0 */
export function sizeOf(file: string): number {
  try {
    return fs.statSync(file).size;
  } catch {
    // 还没有这个文件：从 0 开始
    return 0;
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

/** 已经下到的字节数之后接着下一段，直到下完或出错 */
async function downloadRange(
  url: string,
  part: string,
  opts: DownloadOptions,
): Promise<void> {
  const offset = sizeOf(part);
  const controller = new AbortController();
  const abort = () => controller.abort(opts.signal.reason);
  opts.signal.addEventListener("abort", abort);
  let stall: ReturnType<typeof setTimeout> | undefined;
  const watch = () => {
    clearTimeout(stall);
    stall = setTimeout(
      () => controller.abort(new StallError(opts.stallMs / 1000)),
      opts.stallMs,
    );
  };
  try {
    watch();
    const response = await fetch(url, {
      headers: offset > 0 ? { Range: `bytes=${offset}-` } : {},
      signal: controller.signal,
      redirect: "follow",
    });
    let start = 0;
    let total = 0;
    if (response.status === 206) {
      const match = /^bytes (\d+)-\d+\/(\d+)$/.exec(
        response.headers.get("content-range") ?? "",
      );
      if (!match || Number(match[1]) !== offset) {
        // 续传的位置对不上：半截作废，下一轮从头来
        fs.rmSync(part, { force: true });
        throw retry("resume offset mismatch, restarting");
      }
      start = offset;
      total = Number(match[2]);
    } else if (response.status === 200) {
      // 服务端不认 Range：已有的半截没用了，从头写
      total = Number(response.headers.get("content-length") ?? 0);
    } else if (response.status === 416) {
      fs.rmSync(part, { force: true });
      throw retry("partial file does not match the server, restarting");
    } else {
      throw new HttpStatusError(response.status);
    }
    if (!response.body) throw retry("empty response body");
    const out = fs.createWriteStream(part, { flags: start > 0 ? "a" : "w" });
    // 写流出错（磁盘满、没权限）会发 error 事件：没人接就是主进程的未捕获异常，而不是「下载失败、可以重试」
    let writeError: Error | undefined;
    out.on("error", (err) => {
      writeError ??= err;
    });
    let downloaded = start;
    try {
      for await (const chunk of response.body) {
        watch();
        await new Promise<void>((resolve, reject) =>
          out.write(chunk, (err) => (err ? reject(err) : resolve())),
        );
        if (writeError) throw writeError;
        downloaded += chunk.length;
        opts.onProgress(downloaded, total);
      }
    } finally {
      await new Promise<void>((resolve) => {
        if (out.destroyed) resolve();
        else out.end(() => resolve());
      });
    }
    if (writeError) throw writeError;
    if (total > 0 && sizeOf(part) > total) {
      // 比说好的还长：半成品已经不可信，扔掉从头来（不扔的话每轮都「有进展」，会一直重试下去）
      fs.rmSync(part, { force: true });
      throw retry("got more bytes than announced, restarting");
    }
    if (total > 0 && sizeOf(part) !== total) {
      throw retry(`incomplete: ${sizeOf(part)} / ${total} bytes`);
    }
  } catch (err) {
    // 被看门狗掐断的，换成人话
    const reason = controller.signal.reason;
    throw reason instanceof StallError ? reason : err;
  } finally {
    clearTimeout(stall);
    opts.signal.removeEventListener("abort", abort);
  }
}

/** 把 url 下到 part。暂停、放弃时 signal 被取消，抛出的就是取消的原因 */
export async function download(
  url: string,
  part: string,
  opts: DownloadOptions,
): Promise<void> {
  let idle = 0;
  for (;;) {
    const before = sizeOf(part);
    try {
      await downloadRange(url, part, opts);
      return;
    } catch (err) {
      if (opts.signal.aborted || err instanceof HttpStatusError) throw err;
      // 这一轮下到了新字节就不算失败：慢而不停的链路允许无限次断线续传
      idle = sizeOf(part) > before ? 0 : idle + 1;
      if (idle >= opts.maxRetries) throw err;
      opts.onReconnect(err instanceof Error ? err.message : String(err));
      await wait(opts.backoffMs, opts.signal);
    }
  }
}
