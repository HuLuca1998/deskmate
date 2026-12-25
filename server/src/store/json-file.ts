import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** 原子 JSON 存盘：定时合批异步写，退出时同步 flush；收的一端校验 read 的 unknown。 */
export class JsonFile {
  private timer: NodeJS.Timeout | undefined;
  private pending: unknown;
  private latest: unknown;
  private version = 0;
  private generation = 0;
  private serial: Promise<void> = Promise.resolve();
  private sequence = 0;
  private readonly instance = randomUUID();
  private readonly dir: string | undefined;
  private readonly name: string;
  private readonly compact: boolean;

  /** 不给目录时只放内存；compact 用于可能很大的插件数据。 */
  constructor(
    dir: string | undefined,
    name: string,
    opts?: { compact?: boolean },
  ) {
    this.dir = dir;
    this.name = name;
    this.compact = opts?.compact === true;
  }

  read(): unknown {
    if (!this.dir) return null;
    const file = path.join(this.dir, this.name);
    let text: string;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      return null; /* 不存在（或读不了）：调用方回退默认值。 */
    }
    try {
      return JSON.parse(text);
    } catch (err) {
      // 文件在、但读坏了：调用方会退回默认值，下一次写就把原文件盖掉。先留一份，主人（或我们）还能捞回来
      try {
        fs.copyFileSync(file, `${file}.corrupt`);
        console.warn(
          `[store] ${this.name} is not valid JSON, kept a copy as ${this.name}.corrupt:`,
          err,
        );
      } catch {
        /* 留不下备份也不挡启动 */
      }
      return null;
    }
  }

  /** 写过东西的存盘：退出时一起落盘，新加一个存盘不用记得去退出流程里登记 */
  private static readonly written = new Set<JsonFile>();
  static flushAll(): void {
    // 一个写不进（那个目录没权限、被删了）不能连累后面的：以前第一个抛了，排在它后面的存盘全都不写了
    let first: unknown;
    for (const file of JsonFile.written)
      try {
        file.flush();
      } catch (err) {
        first ??= err;
        console.warn(`[store] ${file.name} flush failed:`, err);
      }
    if (first !== undefined) throw first;
  }

  /** 200ms 内只落最后一份；同一个文件的异步写串行。 */
  write(value: unknown): void {
    JsonFile.written.add(this);
    this.pending = value;
    this.latest = value;
    this.version++;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.dir || this.pending === undefined) return;
      const value = this.pending;
      this.pending = undefined;
      const generation = this.generation;
      const version = this.version;
      const file = path.join(this.dir, this.name);
      const temp = `${file}.${this.instance}.${++this.sequence}.tmp`;
      this.serial = this.serial
        .then(async () => {
          if (generation !== this.generation) return;
          fs.mkdirSync(path.dirname(file), { recursive: true });
          try {
            // flush：写完先落盘再改名。只改名不落盘，这时断电，新名字下可能是一个空文件（旧内容也没了）
            await fs.promises.writeFile(
              temp,
              JSON.stringify(value, null, this.compact ? undefined : 2),
              // 0600：存盘里有对话、项目的密钥文件名、连接配置，只给本人读写
              { flush: true, mode: 0o600 },
            );
            if (generation !== this.generation) return;
            // 代数检查和改名同步完成，discard / flush 不能在中间插入。
            fs.renameSync(temp, file);
            if (version === this.version && generation === this.generation)
              this.latest = undefined;
          } finally {
            fs.rmSync(temp, { force: true });
            if (generation !== this.generation) {
              try {
                fs.rmdirSync(path.dirname(file));
              } catch {
                // 目录不空或已被清理都无需处理，不能删掉新一代写入的内容。
              }
            }
          }
        })
        .catch((err) => {
          /* 与其他存盘隔离；下一次 write/退出 flush 仍可继续。记一行，不然盘满、没权限时没人知道没存上。 */
          console.warn(`[store] ${this.name} write failed:`, err);
        });
    }, 200);
  }

  /** 清缓存、卸载之前使排队和正在写的旧代失效。 */
  discard(): void {
    this.generation++;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
    this.latest = undefined;
  }

  /** 退出时同步写最终值，并使旧异步写不能覆盖它。 */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dir || this.latest === undefined) return;
    this.generation++;
    const file = path.join(this.dir, this.name);
    const temp = `${file}.flush.tmp`;
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(
      temp,
      JSON.stringify(this.latest, null, this.compact ? undefined : 2),
      { flush: true, mode: 0o600 },
    );
    fs.renameSync(temp, file);
    this.pending = undefined;
    this.latest = undefined;
  }
}
