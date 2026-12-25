import assert from "node:assert/strict";
import path from "node:path";
import { Outbox } from "../../chat/dispatch/outbox.ts";
import { JsonFile } from "../../store/json-file.ts";
import { RoleService } from "../roles/service.ts";
import { DispatchService } from "./dispatch.ts";
import type { Spaces } from "./dispatch-space.ts";
import { setup, until } from "./harness.test.ts";

/**
 * 派子 agent 的测试共用的装配（这个文件里没有测试）：上级和下级都是进程内的假 agent（harness.test.ts）。
 * 上级「调工具」由测试直接调 dispatch.call 代替；下级按任务里的 TASK:<做什么> 干活。
 */

export async function tree(
  o: {
    maxDepth?: number;
    maxActive?: number;
    rateMs?: number;
    confirmMs?: number;
    reviewMs?: number;
    nudges?: number;
    spaces?: Spaces;
    spin?: { failing: number; polling: number };
    /** 主对话的权限模式（codex 的模式名）；默认 agent：平常的命令它自己能放行（adr-026 §3.5） */
    leadMode?: string;
    idle?: (id: string, stop: string) => void;
    /** 主人给各家 agent 设的默认配置（新对话、没写这一项的角色会用它） */
    defaults?: Record<string, string>;
  } = {},
) {
  let dispatch: DispatchService | undefined;
  const defaults = o.defaults;
  const settings: Parameters<typeof setup>[3] = defaults
    ? {
        chosenFor: () => ({ ...defaults }),
        observe() {},
        icon: () => undefined,
      }
    : undefined;
  const ctx = setup(undefined, { resume: true }, 60_000, settings, (s) =>
    dispatch?.bridge(s),
  );
  const file = new JsonFile(path.join(ctx.root, "dispatch"), "outbox.json");
  const roles = new RoleService(
    new JsonFile(ctx.root, "roles.json"),
    new JsonFile(ctx.root, "calls.json"),
    ctx.events,
  );
  roles.save(
    { code: "worker", name: "Worker", agent: "codex", intro: "does the task" },
    "owner",
  );
  roles.save(
    {
      code: "reviewer",
      name: "Reviewer",
      agent: "codex",
      intro: "terse reviewer",
      scenes: ["code review"],
      // 用 codex 真有的模式名：派活时角色的模式会按上级的档收窄，认不出的模式会被换掉
      chosen: { mode: "read-only" },
    },
    "owner",
  );
  dispatch = new DispatchService({
    sessions: ctx.sessions,
    roles,
    file,
    wakeMs: 15,
    maxDepth: o.maxDepth,
    maxActive: o.maxActive,
    rateMs: o.rateMs,
    confirmMs: o.confirmMs,
    reviewMs: o.reviewMs,
    nudges: o.nudges,
    ...(o.spaces ? { spaces: o.spaces } : {}),
    spin: o.spin,
    idle: o.idle,
  });
  const project = await ctx.projects.add();
  assert.ok(project);
  const lead = (await ctx.sessions.create(project.id, "codex")).id;
  await ready(ctx.sessions, lead);
  await ctx.sessions.update(lead, {
    config: { id: "mode", value: o.leadMode ?? "agent" },
  });
  if (o.leadMode)
    assert.equal(
      ctx.sessions.raw(lead)?.config.find((c) => c.id === "mode")?.value,
      o.leadMode,
      "主对话的模式设上了",
    );
  const d = dispatch;
  /** 调一个派活工具，回解析好的结果；出错的回 {error} */
  const call = async (
    session: string,
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<Record<string, unknown>> => {
    const r = await d.call(session, `agents__${name}`, args);
    assert.ok(r, name);
    return r.isError ? { error: r.text } : JSON.parse(r.text);
  };
  const start = async (session: string, task: string, role?: string) => {
    const r = await call(session, "start", { role: role ?? "worker", task });
    assert.equal(typeof r.id, "string", JSON.stringify(r));
    return r.id as string;
  };
  /** 发给某个对话的每一轮话（按存盘里的记录） */
  const told = (id: string) =>
    ctx.sessions
      .get(id)
      .events.flatMap((e) =>
        e.type === "notice" || e.type === "user" ? [e] : [],
      );
  /** 假 agent 已经收到 TASK:hold <名字>、正挂着（busy 在进程还没起好时就是真的，不能凭它放行） */
  const holding = async (name: string) => {
    await until(() =>
      ctx.agents.seen.prompts.some((p) => p.includes(`TASK:hold ${name}`))
        ? true
        : undefined,
    );
    await tick(10);
  };
  /** 盘上还没投出去的通知 */
  const boxed = (to: string) => {
    file.flush();
    return new Outbox(file).pending(to);
  };
  return {
    ...ctx,
    dispatch: d,
    roles,
    file,
    lead,
    call,
    start,
    told,
    project,
    holding,
    boxed,
  };
}

export const ready = (
  s: { list(): { id: string; status: string }[] },
  id: string,
) =>
  until(() =>
    s.list().find((x) => x.id === id)?.status === "ready" ? true : undefined,
  );
export const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));
