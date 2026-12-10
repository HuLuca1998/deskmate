import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventHub } from "../http/events-hub.ts";
import { mountAll } from "../http/mount.ts";
import { createApiServer, listen, newToken } from "../http/server.ts";
import { fakeChatLaunch } from "../selfcheck/chat-agent.ts";
import { memoryServices } from "./services.ts";

/**
 * 无头自查的入口（docs/adr-024-web版与三种终端.md §4）：不带 Electron，起整套服务并把界面发给浏览器。
 * 存盘只放内存、对话是假 agent、窗口全是空实现，不读写主人的任何东西，桌面上什么都不出现。
 * 预先放好一个项目、一个对话、一个声明了视图的会话插件，页面一开就有东西可看。
 * 用法：node server/src/headless/index.ts [界面目录]，启动后打一行 READY <地址>（令牌在 # 后面）；
 * 由 scripts/web-check.mjs 起，测完杀掉。
 */

const here = import.meta.dirname;
const webDir = path.resolve(
  process.argv[2] ?? path.join(here, "../../../build/client"),
);
if (!fs.existsSync(path.join(webDir, "index.html"))) {
  // 给开发者看的一行，不是界面文字：用英文，不进词条
  console.error(`client not built: no index.html in ${webDir}; run make build`);
  process.exit(1);
}

const events = new EventHub();
const services = memoryServices(events, {
  launch: fakeChatLaunch,
  // 「取仓库」就是把本地目录拷过去
  git: {
    clone: async (source, _ref, dest) => {
      fs.cpSync(source, dest, { recursive: true });
      // 界面只认像提交号的（contract/plugins/info.ts）
      return "0".repeat(40);
    },
  },
});

const project = fs.mkdtempSync(
  path.join(os.tmpdir(), "deskmate-headless-project-"),
);
fs.mkdirSync(path.join(project, "src"));
fs.writeFileSync(path.join(project, "README.md"), "# Headless check project\n");
fs.writeFileSync(
  path.join(project, "src", "hello.ts"),
  "export const hello = 1;\n",
);
const added = await services.chat.projects.add(project);
if (added) await services.chat.sessions.create(added.id, "codex");

const staged = (await services.plugins.inspect(
  path.join(here, "fixture-plugin"),
  undefined,
)) as { token: string };
await services.plugins.install(staged.token);

const token = newToken();
const server = createApiServer({
  token,
  router: mountAll(services),
  events,
  web: { dir: webDir },
});
const port = await listen(server, Number(process.env.DESKMATE_PORT ?? 0));
console.log(`READY http://127.0.0.1:${port}/#token=${token}`);

const stop = () => {
  server.closeAllConnections();
  server.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
