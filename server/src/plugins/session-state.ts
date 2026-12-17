/**
 * 按对话分的页面状态（插件接口 3.0，adr-034 §2.6）：对话里的插件页面报「我现在看着什么」
 * （workspace 的当前文件、选区），agent 调工具时命令按对话读。插件没有常驻进程，这份放在宿主。
 * 只在内存里：app 重启、插件停了就没了，页面会再报。每个插件最多记 50 个对话，最久没动的先丢。
 */

const MAX_SESSIONS = 50;
const MAX_KEYS = 16;
const MAX_BYTES = 64 * 1024;

export class SessionState {
  private readonly byPlugin = new Map<
    string,
    Map<string, Map<string, unknown>>
  >();

  set(plugin: string, session: string, key: string, value: unknown): void {
    const size = JSON.stringify(value ?? null).length;
    if (size > MAX_BYTES) throw new RangeError("session state too large");
    let sessions = this.byPlugin.get(plugin);
    if (!sessions) {
      sessions = new Map();
      this.byPlugin.set(plugin, sessions);
    }
    const keys = sessions.get(session) ?? new Map<string, unknown>();
    // 挪到最后：最近动过的
    sessions.delete(session);
    sessions.set(session, keys);
    if (value === null || value === undefined) keys.delete(key);
    else {
      if (!keys.has(key) && keys.size >= MAX_KEYS)
        throw new RangeError("too many session keys");
      keys.set(key, value);
    }
    while (sessions.size > MAX_SESSIONS) {
      const oldest = sessions.keys().next().value;
      if (oldest === undefined) break;
      sessions.delete(oldest);
    }
  }

  get(plugin: string, session: string, key: string): unknown {
    return this.byPlugin.get(plugin)?.get(session)?.get(key) ?? null;
  }

  forget(plugin: string): void {
    this.byPlugin.delete(plugin);
  }
}
