import { CodexService } from "./service.ts";

/** 测试用：codex 目录指向一个不存在的地方，读出来都是「没有」，不碰主人的文件 */
export function memoryCodex(events: {
  publish(type: "codex.changed", payload: unknown): unknown;
}): CodexService {
  return new CodexService({
    home: "/nonexistent-deskmate-home",
    env: async () => ({}),
    events,
  });
}
