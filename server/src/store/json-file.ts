import fs from "node:fs";
import path from "node:path";

/**
 * 存在用户数据目录里的一个 JSON 文件。
 * 读回来的东西是 unknown，由用它的一方逐项检查（docs/rules/05-electron.md §3）；
 * 写的时候先写临时文件再改名，写到一半断电也不会留下半个文件。
 * 文件名带版本号（…-v1.json），改了存的东西的形状就升版本，不兼容旧的。
 */
export class JsonFile {
  private timer: NodeJS.Timeout | undefined;
  private pending: unknown;

  private readonly dir: string | undefined;
  private readonly name: string;

  /** dir 为 undefined 时什么都不读不写（自查脚本用，免得动到主人的存盘） */
  constructor(dir: string | undefined, name: string) {
    this.dir = dir;
    this.name = name;
  }

  read(): unknown {
    if (!this.dir) return null;
    try {
      return JSON.parse(
        fs.readFileSync(path.join(this.dir, this.name), "utf8"),
      );
    } catch {
      // 没有这个文件或读坏了：当作没存过，由调用方退回默认值
      return null;
    }
  }

  /** 攒 200ms 再写：拖颜色、拖宽度时一秒会改很多次 */
  write(value: unknown): void {
    this.pending = value;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 200);
  }

  /** 丢弃尚未落盘的缓存写入（清理缓存或卸载删除文件前调用，避免定时器事后把旧文件写回来） */
  discard(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = undefined;
  }

  /** 退出前调用，把还没写下去的那一份写掉 */
  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.dir || this.pending === undefined) return;
    const file = path.join(this.dir, this.name);
    const temp = `${file}.tmp`;
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(temp, JSON.stringify(this.pending, null, 2));
    fs.renameSync(temp, file);
    this.pending = undefined;
  }
}
