import os from "node:os";
import path from "node:path";
import type { EventHub } from "../../http/events-hub.ts";
import type { DeskmateHome } from "../../store/home.ts";
import { JsonFile } from "../../store/json-file.ts";
import { EnvironmentService, openWithTerminal } from "./service.ts";

/** 入口用：环境服务接上专属目录、推送、真的网络和「终端」 */
export function createEnvironment(opts: {
  home: DeskmateHome | undefined;
  events: EventHub;
  packaged: boolean;
  /** 「在终端里打开」怎么做；不给就开系统的终端 */
  openInTerminal?: (command: string) => Promise<void>;
}): EnvironmentService {
  return new EnvironmentService({
    home: os.homedir(),
    tools: opts.home?.toolsDir ?? path.join(os.tmpdir(), "deskmate-tools"),
    resources: opts.packaged ? process.resourcesPath : undefined,
    store: new JsonFile(opts.home?.configDir, "environment-v1.json"),
    events: opts.events,
    fetch: (url, init) => fetch(url, init),
    arch: process.arch,
    shell: process.env.SHELL || "/bin/zsh",
    openInTerminal: opts.openInTerminal ?? openWithTerminal,
  });
}
