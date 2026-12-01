import fs from "node:fs";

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
  /** 给人看的一句话（断线续传中……） */
  onNote(message: string): void;
}

/** 服务端明确拒绝（404、403……），重试也没用 */
export class HttpStatusError extends Error {}

class StallError extends Error {}

function sizeOf(file: string): number {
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
      () =>
        controller.abort(
          new StallError(`连续 ${opts.stallMs / 1000} 秒没有收到数据`),
        ),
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
        throw new Error("续传位置对不上，从头重下");
      }
      start = offset;
      total = Number(match[2]);
    } else if (response.status === 200) {
      // 服务端不认 Range：已有的半截没用了，从头写
      total = Number(response.headers.get("content-length") ?? 0);
    } else if (response.status === 416) {
      fs.rmSync(part, { force: true });
      throw new Error("半成品和服务器上的对不上，从头重下");
    } else {
      throw new HttpStatusError(`下载被拒绝：HTTP ${response.status}`);
    }
    if (!response.body) throw new Error("服务器没有回内容");
    const out = fs.createWriteStream(part, { flags: start > 0 ? "a" : "w" });
    let downloaded = start;
    try {
      for await (const chunk of response.body) {
        watch();
        await new Promise<void>((resolve, reject) =>
          out.write(chunk, (err) => (err ? reject(err) : resolve())),
        );
        downloaded += chunk.length;
        opts.onProgress(downloaded, total);
      }
    } finally {
      await new Promise<void>((resolve) => out.end(resolve));
    }
    if (total > 0 && sizeOf(part) > total) {
      // 比说好的还长：半成品已经不可信，扔掉从头来（不扔的话每轮都「有进展」，会一直重试下去）
      fs.rmSync(part, { force: true });
      throw new Error("下下来的比服务器说的还长，从头重下");
    }
    if (total > 0 && sizeOf(part) !== total) {
      throw new Error(`没下完：${sizeOf(part)} / ${total} 字节`);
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
      const why = err instanceof Error ? err.message : String(err);
      opts.onNote(`连接断了（${why}），接着下……`);
      await wait(opts.backoffMs, opts.signal);
    }
  }
}
