import type { AppInfo } from "../../contract/checks.ts";

/** 主人是谁、app 是哪一版。取值的办法由入口交进来（os、electron 的 app），这里不认识它们 */
export class AppService {
  private readonly read: () => AppInfo;

  constructor(read: () => AppInfo) {
    this.read = read;
  }

  info(): AppInfo {
    return this.read();
  }
}
