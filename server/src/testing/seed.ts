import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonicalArgs } from "../contract/chat/tool-views.ts";
import type { EventHub } from "../http/events-hub.ts";
import type { Services } from "../http/mount.ts";
import { MEMO_SAVE } from "./chat-agent-memo.ts";
import { seedGitRepo } from "./seed-git.ts";
import { seedTeam } from "./seed-team.ts";

/**
 * 无头自查的示例数据（serve.ts --test 时放，adr-030 §5）：一个项目、一个对话、一个声明了视图的会话插件，页面一开就有东西可看。
 * seed 可包含 team，用于预置多层任务树、角色、评分和目标（adr-026）。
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
  seedGitRepo(project);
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
    // 项目设置的「资源」一节要有东西：跑一次它的 resources 命令（插件接口 3.0 没有常驻，不会自己报）
    await services.pluginHost.run("bench", "resources", null).catch(() => {});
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
  const want = opts.seed.split(",");
  if (!opts.real && want.includes("team") && added)
    await seedTeam(services.chat, added.id);
  if (!opts.real && want.includes("spaces") && added)
    await seedKeptSpace(services, added.id);
  seedMemo(services, events);
}

/**
 * 「spaces」场景（adr-031 §5）：一个已归档、工作区里留着没提交改动的对话，项目设置的「留着的工作区」才有东西可看
 */
async function seedKeptSpace(services: Services, projectId: string) {
  const sessions = services.chat.sessions;
  const meta = await sessions.create(projectId, "codex");
  const dir = sessions.raw(meta.id)?.cwd;
  if (!dir) return;
  fs.writeFileSync(path.join(dir, "NOTES.md"), "draft release notes\n");
  await sessions.update(meta.id, { title: "Draft release notes" });
  await sessions.update(meta.id, { archived: true });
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
