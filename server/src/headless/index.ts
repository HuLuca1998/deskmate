import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalArgs } from "../contract/chat/tool-views.ts";
import { EventHub } from "../http/events-hub.ts";
import { mountAll } from "../http/mount.ts";
import { createApiServer, listen, newToken } from "../http/server.ts";
import { handleMcpHttp } from "../mcp/gateway.ts";
import { fakeChatLaunch } from "../selfcheck/chat-agent.ts";
import { MEMO_SAVE } from "../selfcheck/chat-agent-memo.ts";
import { seedTeam } from "./seed-team.ts";
import { memoryServices } from "./services.ts";

/**
 * 无头自查的入口（docs/adr-024-web版与三种终端.md §4）：不带 Electron，起整套服务并把界面发给浏览器。
 * 存盘只放内存、对话是假 agent、窗口全是空实现，不读写主人的任何东西，桌面上什么都不出现。
 * 预先放好一个项目、一个对话、一个声明了视图的会话插件，页面一开就有东西可看。
 * 用法：node server/src/headless/index.ts [界面目录]，启动后打一行 READY <地址>（令牌在 # 后面）；
 * 环境变量 DESKMATE_AGENTS=real：对话换成主人装的真 codex、agy 和真的 MCP 网关，装配和客户端同一份，数据放临时目录；
 * 这时 agent 会真的在项目目录里读写、跑命令，用主人的账号额度。
 * 环境变量 DESKMATE_SEED=push,grant,team：预置一张待答的推送确认框 / 一张「Git 写」授权卡（宿主画的这两样在浏览器里没法靠插件触发）/
 * 一棵派了几层下级的任务树加角色、评分和目标（seed-team.ts，adr-026 的界面要看的）；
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
// DESKMATE_AGENTS=real：对话用主人装的真 agent 和真网关（和客户端同一份装配），不放假 agent、不摆示例任务树
const real = process.env.DESKMATE_AGENTS === "real";
let port = 0;
const services = memoryServices(events, {
  ...(real ? { real: { port: () => port } } : { launch: fakeChatLaunch }),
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
if (added && !real) await services.chat.sessions.create(added.id, "codex");

const staged = (await services.plugins.inspect(
  path.join(here, "fixture-plugin"),
  undefined,
)) as { token: string };
await services.plugins.install(staged.token);

seedCards(process.env.DESKMATE_SEED ?? "", added);
if (
  !real &&
  (process.env.DESKMATE_SEED ?? "").split(",").includes("team") &&
  added
)
  await seedTeam(services.chat, added.id);
seedMemo();

const token = newToken();
const server = createApiServer({
  token,
  router: mountAll(services),
  events,
  web: { dir: webDir },
  // /mcp/ 下是 MCP 网关：真 agent 经它拿到 Deskmate 的工具（派子 agent、目标）
  mcp: (req, res, pathname) =>
    handleMcpHttp(req, res, pathname, services.mcp, "9.9.9"),
});
port = await listen(server, Number(process.env.DESKMATE_PORT ?? 0));
console.log(`READY http://127.0.0.1:${port}/#token=${token}`);

const stop = () => {
  server.closeAllConnections();
  server.close();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);

/** 预置宿主画的卡：推送确认框（落后远端、几十个文件，够看版式）和「Git 写」授权卡。没人等结果，点了只是关掉 */
function seedCards(
  seed: string,
  project: { id: string; name: string } | undefined,
): void {
  const workspace = services.workspace;
  if (!workspace || !project) return;
  const want = new Set(seed.split(",").filter(Boolean));
  if (want.has("grant"))
    void workspace.requests.request("bench", "headless", project.id, {
      files: false,
      git: false,
      gitWrite: true,
    });
  if (!want.has("push")) return;
  const oid = (n: number) => n.toString(16).padStart(40, "0");
  const dirs = [
    "server/config",
    "server/internal/tables",
    "docs/dev",
    "web/src/components/chat",
  ];
  const files = Array.from({ length: 46 }, (_, i) => ({
    path: `${dirs[i % dirs.length]}/file-${i}.${i % 3 ? "go" : "md"}`,
    added: i % 7 === 0 ? null : (i * 13) % 90,
    deleted: i % 7 === 0 ? null : (i * 5) % 40,
  }));
  void workspace.pushes.ask("bench", project, {
    branch: "feat/session-views",
    remote: "origin",
    remoteBranch: "feat/session-views",
    tracked: true,
    localOid: oid(1),
    remoteOid: oid(2),
    ahead: Array.from({ length: 22 }, (_, i) => ({
      oid: oid(100 + i),
      parents: [oid(101 + i)],
      author: i % 4 ? "luca" : "a-colleague-with-a-long-name",
      email: "dev@example.invalid",
      time: 1_796_800_000 - i * 3600,
      subject: `fix(tables): headless sample commit ${22 - i} with a subject long enough to be cut`,
    })),
    aheadTotal: 22,
    behind: 3,
    files,
    filesTotal: files.length,
  });
}

/**
 * 「memo」场景的网关那一半（adr-028）：无头里没有插件沙箱，主人一说 memo，就照 MEMO_SAVE 记一条网关调用，
 * 带一张能撤回的回执；撤回、恢复直接算成功。内存版对话的挂载令牌都是 "memory"。
 */
function seedMemo() {
  const sessions = services.chat.sessions;
  sessions.receipts = async () => ({ content: [{ type: "text", text: "ok" }] });
  let n = 0;
  events.subscribe((e) => {
    if (e.type !== "sessions.event") return;
    const p = e.payload as { events?: { type?: string; text?: string }[] };
    if (!p.events?.some((x) => x.type === "user" && x.text === "memo")) return;
    const id = `g_memo${++n}`;
    const base = {
      id,
      tool: MEMO_SAVE.tool,
      title: "Save memory",
      plugin: "memo",
      args: canonicalArgs(MEMO_SAVE.args) ?? "",
    };
    setTimeout(() => {
      sessions.recordCall("memory", { ...base, state: "running" });
      sessions.recordCall("memory", {
        ...base,
        state: "done",
        ms: 42,
        view: {
          kind: "receipt",
          summary: `Saved memory: ${MEMO_SAVE.args.title}`,
          receipt: {
            id: "m-7q2w8e",
            title: `Saved memory: ${MEMO_SAVE.args.title}`,
            scope: "This project",
            changes: [
              { label: "Title", after: MEMO_SAVE.args.title },
              { label: "Body", after: MEMO_SAVE.args.body },
              { label: "Tags", after: MEMO_SAVE.args.tags.join(", ") },
            ],
            undo: true,
          },
        },
      });
    }, 350);
  });
}
