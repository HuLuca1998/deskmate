import fs from "node:fs";
import path from "node:path";
import { format } from "node:util";

/**
 * 运行日志（adr-014 的 logs/）：主进程的 console 输出同时写进 logs/main.log，带时间和级别。
 * 出了「更新后没重启」这类事，事后能查到发生了什么。满 1 MB 换一份（留一份 main.log.1）。
 * 只写本机文件，不往外发。
 */

const MAX_BYTES = 1024 * 1024;
const MAX_LINE = 4000;

let current: string | undefined;

/** logs 目录下某个文件的路径；没装日志（自查、测试）回 undefined */
export function logPath(name: string): string | undefined {
  return current ? path.join(current, name) : undefined;
}

/** 一行：本地时间、级别、内容；换行压成 ↵，太长截断 */
export function formatLine(now: Date, level: string, args: unknown[]): string {
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const time = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`;
  let text = format(...args).replaceAll("\n", " ↵ ");
  if (text.length > MAX_LINE) text = `${text.slice(0, MAX_LINE)}…`;
  return `${time} ${level.padEnd(5)} ${text}\n`;
}

export class LogFile {
  private readonly file: string;
  private readonly max: number;
  private size: number;

  constructor(file: string, max = MAX_BYTES) {
    this.file = file;
    this.max = max;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    try {
      this.size = fs.statSync(file).size;
    } catch {
      this.size = 0;
    }
  }

  write(level: string, args: unknown[]): void {
    const line = formatLine(new Date(), level, args);
    const bytes = Buffer.byteLength(line);
    try {
      if (this.size + bytes > this.max && this.size > 0) {
        fs.renameSync(this.file, `${this.file}.1`);
        this.size = 0;
      }
      fs.appendFileSync(this.file, line);
      this.size += bytes;
    } catch {
      // 写不了日志不该影响 app
    }
  }
}

/**
 * 装上：console.log / warn / error 照常打到终端，同时写进 logs/main.log；
 * 未捕获的异常也记一笔（用 monitor，不改变原来崩不崩的行为）。dir 为空（自查）什么都不做。
 */
export function installLogFile(dir: string | undefined, version: string): void {
  if (!dir || current) return;
  current = dir;
  const file = new LogFile(path.join(dir, "main.log"));
  for (const level of ["log", "warn", "error"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      file.write(level === "log" ? "info" : level, args);
    };
  }
  process.on("uncaughtExceptionMonitor", (err) => file.write("fatal", [err]));
  file.write("info", [
    `start ${version} pid ${process.pid} ${process.execPath}`,
  ]);
}
