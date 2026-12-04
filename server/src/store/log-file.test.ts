import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { formatLine, LogFile, logPath } from "./log-file.ts";

test("一行日志：本地时间到毫秒、级别、内容按 console 的格式拼；换行压成一行，太长截断", () => {
  const at = new Date(2026, 11, 4, 9, 5, 7, 42);
  assert.equal(
    formatLine(at, "info", ["update: %s", "restarting", 3]),
    "2026-12-04 09:05:07.042 info  update: restarting 3\n",
  );
  assert.equal(
    formatLine(at, "error", ["a\nb"]),
    "2026-12-04 09:05:07.042 error a ↵ b\n",
  );
  const long = formatLine(at, "info", ["x".repeat(5000)]);
  assert.ok(long.length < 4100 && long.endsWith("…\n"));
});

test("满了换一份：旧的挪成 .1（只留一份），接着从头写；已有的文件接着算大小", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dm-log-"));
  const file = path.join(dir, "main.log");
  fs.writeFileSync(file, "x".repeat(180));
  const log = new LogFile(file, 200);
  log.write("info", ["first"]);
  assert.equal(fs.readFileSync(`${file}.1`, "utf8"), "x".repeat(180));
  assert.match(fs.readFileSync(file, "utf8"), /info {2}first\n$/);
  log.write("info", ["second"]);
  assert.equal(
    fs.readFileSync(file, "utf8").split("\n").length,
    3,
    "没满就接着往后写",
  );
  for (let i = 0; i < 10; i++) log.write("info", [`n${i}`]);
  assert.ok(fs.statSync(file).size <= 200);
  assert.ok(!fs.existsSync(`${file}.2`));
});

test("没装日志（自查、测试）时 logPath 回 undefined", () => {
  assert.equal(logPath("relaunch.log"), undefined);
});
