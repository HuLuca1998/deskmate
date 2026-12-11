import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalArgs } from "../contract/chat/tool-views.ts";
import type { EventHub } from "../http/events-hub.ts";
import type { Services } from "../http/mount.ts";
import { MEMO_SAVE } from "./chat-agent-memo.ts";
import { seedTeam } from "./seed-team.ts";

/**
 * 无头自查的示例数据（serve.ts --test 时放，adr-030 §5）：一个项目、一个对话、一个声明了视图的会话插件，页面一开就有东西可看。
 * seed 是逗号隔开的几样：push、grant（宿主画的推送确认框、「Git 写」授权卡，浏览器里没法靠插件触发）、
 * team（一棵派了几层下级的任务树加角色、评分和目标，adr-026 的界面要看的）。
 * real：对话用的是主人装的真 agent，不建示例对话、不摆任务树。
 */
export async function seedDemo(
  services: Services,
  events: EventHub,
  opts: { seed: string; real: boolean; plugins?: string[] },
): Promise<void> {
  const project = fs.mkdtempSync(
    path.join(os.tmpdir(), "deskmate-headless-project-"),
  );
  fs.mkdirSync(path.join(project, "src"));
  fs.writeFileSync(
    path.join(project, "README.md"),
    "# Headless check project\n",
  );
  fs.writeFileSync(
    path.join(project, "src", "hello.ts"),
    "export const hello = 1;\n",
  );
  const added = await services.chat.projects.add(project);
  if (added && !opts.real)
    await services.chat.sessions.create(added.id, "codex");
  // 自查插件：点名装别的插件（make plugin-check）时不装，免得视图重名
  if (!opts.plugins?.length) {
    const staged = (await services.plugins.inspect(
      path.join(import.meta.dirname, "fixture-plugin"),
      undefined,
    )) as { token: string };
    await services.plugins.install(staged.token);
  }
  // 本机的插件仓库（make plugin-check）：装不上的记一行，接着起，由检查脚本报出来
  for (const dir of opts.plugins ?? []) {
    try {
      const s = (await services.plugins.inspect(dir, undefined)) as {
        token: string;
      };
      await services.plugins.install(s.token);
      console.error(`PLUGIN_INSTALLED ${dir}`);
    } catch (err) {
      const e = err as { message?: string; params?: unknown };
      console.error(
        `PLUGIN_INSTALL_FAILED ${dir} ${e.message ?? String(err)} ${JSON.stringify(e.params ?? {})}`,
      );
    }
  }
  seedCards(services, opts.seed, added);
  const want = opts.seed.split(",");
  if (!opts.real && want.includes("team") && added)
    await seedTeam(services.chat, added.id);
  seedMemo(services, events);
}

/** 预置宿主画的卡：推送确认框（落后远端、几十个文件，够看版式）和「Git 写」授权卡。没人等结果，点了只是关掉 */
function seedCards(
  services: Services,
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
 * 带一张能撤回的回执；撤回、恢复直接算成功。按那个对话的挂载令牌记，和网关真记的一样。
 */
function seedMemo(services: Services, events: EventHub) {
  const sessions = services.chat.sessions;
  sessions.receipts = async () => ({ content: [{ type: "text", text: "ok" }] });
  let n = 0;
  events.subscribe((e) => {
    if (e.type !== "sessions.event") return;
    const p = e.payload as {
      sessionId?: string;
      events?: { type?: string; text?: string }[];
    };
    if (!p.events?.some((x) => x.type === "user" && x.text === "memo")) return;
    const mount = p.sessionId ? sessions.mountOf(p.sessionId) : undefined;
    if (!mount) return;
    const id = `g_memo${++n}`;
    const base = {
      id,
      tool: MEMO_SAVE.tool,
      title: "Save memory",
      plugin: "memo",
      args: canonicalArgs(MEMO_SAVE.args) ?? "",
    };
    setTimeout(() => {
      sessions.recordCall(mount, { ...base, state: "running" });
      sessions.recordCall(mount, {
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
