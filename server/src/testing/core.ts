import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Core } from "../core/create.ts";
import { createCore } from "../core/create.ts";
import type { CoreHost } from "../core/host.ts";
import { fakeChatLaunch } from "./chat-agent.ts";
import { writeCodexSample } from "./codex-sample.ts";

/**
 * 测试用的 core（adr-030 §5）：和外壳、serve.ts 同一份装配，只是数据目录是新建的临时目录、端口随机、
 * 测试态（不碰主人的系统）、对话是进程内的假 agent（给 real 就用主人装的真 agent）。
 * Codex 设置页读写的是临时目录里的样例配置，不碰 ~/.codex。dispose() 收掉服务、删目录。
 */
export async function testCore(
  over: Partial<CoreHost> & { real?: boolean } = {},
): Promise<Core & { dispose(): Promise<void> }> {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-test-"));
  process.env.DESKMATE_CODEX_HOME ??= writeCodexSample(
    path.join(root, "codex-sample"),
  );
  const { real, ...host } = over;
  const core = await createCore({
    version: "9.9.9",
    build: {
      shell: null,
      packaged: false,
      repo: null,
      apiBase: "http://127.0.0.1:1",
    },
    homeDir: path.join(root, "home"),
    port: { kind: "exact", port: 0 },
    mode: "test",
    dev: true,
    idle: true,
    log: () => {},
    exit: () => {},
    ...(real ? {} : { fakeLaunch: fakeChatLaunch }),
    ...host,
  });
  return {
    ...core,
    async dispose() {
      await core.shutdown(0);
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
