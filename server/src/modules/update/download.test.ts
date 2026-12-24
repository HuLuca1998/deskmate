import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { type DownloadOptions, download, HttpStatusError } from "./download.ts";

// 随机字节：重复的内容会让「从头下」和「接着下」拼出一样的结果，测不出错
const BODY = randomBytes(10_000);

interface Behaviour {
  /** 这一次请求只回前多少字节就断开 */
  cutAt?: number;
  /** 回到一半就不动了（模拟停滞） */
  hangAt?: number;
  status?: number;
  ignoreRange?: boolean;
  /** 声称从 Range 那里接着发（206），实际却从头发整份 */
  lieRange?: boolean;
}

/** 本地造一个下载服务：按 plan 依次决定每次请求怎么回 */
async function serve(
  plan: Behaviour[],
): Promise<{ url: string; ranges: string[]; close(): void }> {
  const ranges: string[] = [];
  let n = 0;
  const server = http.createServer((req, res) => {
    const how = plan[Math.min(n++, plan.length - 1)] ?? {};
    ranges.push(req.headers.range ?? "");
    if (how.status) {
      res.writeHead(how.status).end();
      return;
    }
    const match = /bytes=(\d+)-/.exec(req.headers.range ?? "");
    const from = match && !how.ignoreRange ? Number(match[1]) : 0;
    const headers: Record<string, string | number> = {
      "content-length": how.lieRange ? BODY.length : BODY.length - from,
    };
    if (from > 0)
      headers["content-range"] =
        `bytes ${from}-${BODY.length - 1}/${BODY.length}`;
    res.writeHead(from > 0 ? 206 : 200, headers);
    const slice = how.lieRange ? BODY : BODY.subarray(from);
    if (how.hangAt !== undefined) {
      res.write(slice.subarray(0, how.hangAt));
      return; // 不结束、也不再写：停滞
    }
    if (how.cutAt !== undefined) {
      res.write(slice.subarray(0, how.cutAt), () => res.destroy());
      return;
    }
    res.end(slice);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  // 测试断言失败时走不到 close：别让这个服务把测试进程挂住不退
  server.unref();
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/a.zip`,
    ranges,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

function options(
  over: Partial<DownloadOptions> = {},
): DownloadOptions & { notes: string[] } {
  const notes: string[] = [];
  return {
    stallMs: 300,
    maxRetries: 3,
    backoffMs: 10,
    signal: new AbortController().signal,
    onProgress: () => {},
    onReconnect: (m) => notes.push(m),
    notes,
    ...over,
  };
}

const tmp = () =>
  path.join(fs.mkdtempSync(path.join(os.tmpdir(), "dl-")), "part");

test("一口气下完", async () => {
  const s = await serve([{}]);
  const part = tmp();
  await download(s.url, part, options());
  s.close();
  assert.deepEqual(fs.readFileSync(part), BODY);
});

test("断了按 Range 接着下，不从头来；每次都有进展就不算失败", async () => {
  const s = await serve([
    { cutAt: 2000 },
    { cutAt: 2000 },
    { cutAt: 2000 },
    {},
  ]);
  const part = tmp();
  // 断了三次，比重试上限（2）还多，但每次都下到了新字节，所以照样下完
  const opts = options({ maxRetries: 2 });
  await download(s.url, part, opts);
  s.close();
  assert.deepEqual(fs.readFileSync(part), BODY);
  assert.deepEqual(s.ranges, ["", "bytes=2000-", "bytes=4000-", "bytes=6000-"]);
  assert.equal(opts.notes.length, 3);
});

test("停滞按看门狗断开，再接着下", { timeout: 5000 }, async () => {
  const s = await serve([{ hangAt: 2000 }, {}]);
  const part = tmp();
  const opts = options();
  await download(s.url, part, opts);
  s.close();
  assert.deepEqual(fs.readFileSync(part), BODY);
  assert.equal(s.ranges[1], "bytes=2000-");
  assert.match(opts.notes[0] ?? "", /err\.update\.stalled/);
});

test("连续几次一点进展都没有才放弃", { timeout: 5000 }, async () => {
  const s = await serve([{ hangAt: 0 }]);
  const part = tmp();
  await assert.rejects(
    download(s.url, part, options({ maxRetries: 2 })),
    /err\.update\.stalled/,
  );
  s.close();
  assert.equal(s.ranges.length, 2);
});

test("服务端明确拒绝的不重试", async () => {
  const s = await serve([{ status: 404 }]);
  await assert.rejects(download(s.url, tmp(), options()), HttpStatusError);
  s.close();
  assert.equal(s.ranges.length, 1);
});

test("服务端不认 Range 时从头写，不把两段拼在一起", {
  timeout: 5000,
}, async () => {
  const s = await serve([{ cutAt: 3000 }, { ignoreRange: true }]);
  const part = tmp();
  await download(s.url, part, options());
  s.close();
  assert.deepEqual(fs.readFileSync(part), BODY);
  // 第二次就下完了，没有因为拼错再来一轮
  assert.equal(s.ranges.length, 2);
});

test("下下来的比说好的长：扔掉从头来，不会一直重试", {
  timeout: 5000,
}, async () => {
  // 第一次断在一半；第二次服务端无视 Range 从头发，但标成接着发（206），文件就会比总长还长
  const s = await serve([{ cutAt: 3000 }, { lieRange: true }, {}]);
  const part = tmp();
  await download(s.url, part, options());
  s.close();
  assert.deepEqual(fs.readFileSync(part), BODY);
});

test("暂停：取消之后停下，半成品留着", async () => {
  const s = await serve([{ hangAt: 4000 }]);
  const part = tmp();
  const controller = new AbortController();
  const done = download(
    s.url,
    part,
    options({ signal: controller.signal, stallMs: 5000 }),
  );
  await new Promise((r) => setTimeout(r, 150));
  controller.abort(new Error("暂停"));
  await assert.rejects(done, /暂停/);
  s.close();
  assert.equal(fs.statSync(part).size, 4000);
});

test("写不进盘（目录不在、磁盘满）：下载失败回给调用方，不是主进程的未捕获异常", async () => {
  const s = await serve([{}]);
  const nowhere = path.join(
    os.tmpdir(),
    `dl-missing-${process.pid}`,
    "sub",
    "part",
  );
  await assert.rejects(download(s.url, nowhere, options({ maxRetries: 1 })));
  s.close();
});
