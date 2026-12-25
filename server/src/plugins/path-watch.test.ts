import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { PathWatch } from "./path-watch.ts";

test("一直有东西在写的目录：不用等它安静下来，攒够最长等待就先报一批", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pw-busy-"));
  const batches: number[] = [];
  // 去抖 300 毫秒，最长等待是它的 10 倍
  const watch = new PathWatch(
    (_id, _frame, b) => batches.push(b.paths.length),
    300,
  );
  try {
    assert.equal(watch.set("bench", "f1", [dir]), 1);
    // macOS 的 fs.watch 刚挂上那一小会儿收不到变化
    await delay(200);
    let during = 0;
    // 每 100 毫秒写一次同一个文件，连写 4.5 秒：间隔一直小于去抖时间，永远「安静不下来」
    for (let i = 0; i < 45; i++) {
      fs.writeFileSync(path.join(dir, "busy.log"), String(i));
      await delay(100);
      during = batches.length;
    }
    assert.ok(during >= 1, `还在写的时候就该报过了，实际 ${during} 批`);
  } finally {
    watch.stop("bench", "f1");
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
