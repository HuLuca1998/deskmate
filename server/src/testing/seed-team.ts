import { dispatchOf } from "../contract/chat/dispatch-view.ts";
import { canonicalArgs } from "../contract/chat/tool-views.ts";
import type { Services } from "../http/mount.ts";

/**
 * 无头自查的示例数据（DESKMATE_SEED=team）：派子 agent 那一套的界面要看的东西（adr-026）。
 * 另开一个主对话（Refactor the billing module），它报了计划、派了几个下级（有的做完了、有的还在干、有的又往下派了一层、
 * 有一个正等上级答权限），配了几个角色并打过分，设了一个带完成标准的目标。下级是假 agent，收到任务答一句就交活。
 */
export async function seedTeam(
  chat: Services["chat"],
  projectId: string,
): Promise<void> {
  const { sessions, dispatch, roles, goals } = chat;
  if (!dispatch) return;
  let seq = 0;
  /**
   * 对话流里记一条网关调用（和真实运行时网关在 modules/mcp/service.ts 记的同一种事件），带上派遣卡片数据：
   * 示例数据绕过 agent 直接调派遣服务，不记的话对话里没有这几次调用，无头自查截不到派遣卡片
   */
  const record = (
    session: string,
    tool: string,
    args: Record<string, unknown>,
    ok: unknown,
    failed = false,
  ) => {
    const d = failed ? undefined : dispatchOf(tool, args, ok);
    const encoded = canonicalArgs(args);
    sessions.note(session, {
      t: Date.now(),
      type: "mcp",
      call: {
        id: `seed_${++seq}`,
        tool,
        title: tool,
        state: failed ? "failed" : "done",
        ms: 40,
        ...(encoded === undefined ? {} : { args: encoded }),
        ...(d ? { view: { kind: "dispatch", dispatch: d } } : {}),
        ...(ok === undefined ? {} : { result: { text: JSON.stringify(ok) } }),
      },
    });
  };
  const call = async (
    session: string,
    name: string,
    args: Record<string, unknown>,
  ) => {
    const tool = `agents__${name}`;
    const r = await dispatch.call(session, tool, args);
    const ok =
      r && !r.isError ? (JSON.parse(r.text) as Record<string, unknown>) : {};
    record(session, tool, args, ok, r?.isError === true);
    return ok;
  };
  const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

  roles.save(
    {
      code: "explorer",
      name: "Code explorer",
      agent: "codex",
      chosen: { model: "gpt-6.2-mini", mode: "read-only" },
      scenes: [
        "Map out the structure of a piece of code",
        "Find where a behaviour is implemented",
      ],
      intro:
        "Read only, never edit. List entry points and call chains first, then answer; cite file paths and line numbers.",
    },
    "owner",
  );
  roles.save(
    {
      code: "implementer",
      name: "Implementer",
      agent: "codex",
      chosen: { model: "gpt-6.2-sol", mode: "agent" },
      scenes: ["Change code following a written plan", "Add tests"],
      intro:
        "Implement the brief without widening its scope. Run the related tests and report changed files and results.",
    },
    "owner",
  );
  roles.save(
    {
      code: "reviewer",
      name: "Reviewer",
      agent: "agy",
      scenes: ["Code review", "Hunt regressions"],
      intro:
        "Go through the change item by item, order findings by severity, give a location and a reason for each.",
    },
    "owner",
  );
  roles.save(
    {
      code: "doc-writer",
      name: "Doc writer",
      agent: "agy",
      scenes: ["Update the README and the change notes"],
      intro: "Write the change up for users: conclusion first, details after.",
    },
    "agent",
  );

  const lead = (await sessions.create(projectId, "codex")).id;
  await settle();
  await sessions.update(lead, { title: "Refactor the billing module" });
  await call(lead, "plan", {
    steps: [
      { text: "Map the current billing flow", status: "completed" },
      { text: "Extract rate calculation", status: "in_progress" },
      { text: "Add regression tests", status: "in_progress" },
      { text: "Review and merge", status: "pending" },
      { text: "Update the docs", status: "pending" },
    ],
  });

  // 做完并打过分的
  const explorer = String(
    (
      await call(lead, "start", {
        role: "explorer",
        task: "List the entry points and call chains of the billing flow",
        step: "Map the current billing flow",
      })
    ).id,
  );
  await settle();
  // 等回来的结果：派遣卡片逐个列出交回的下级和它最后说的话（真实运行时这是 agents__wait 的返回）
  record(
    lead,
    "agents__wait",
    { timeout_s: 60 },
    {
      events: [
        {
          from: explorer,
          type: "finished",
          result: "done",
          role: "explorer",
          report:
            "Billing has two entry points: the checkout API (api/checkout.ts:41) and the monthly invoice job (jobs/invoice.ts:12). Both go through rates/load.ts, which reads the config table directly in three places.",
        },
      ],
    },
  );
  await call(lead, "rate", {
    id: explorer,
    dimensions: { correct: 92, complete: 85, on_brief: 95, efficient: 78 },
    task_type: "code exploration",
    reason: "Call chains are complete; missed one scheduled-job entry point",
  });

  // 还在干、自己又往下派了一层的
  const impl = String(
    (
      await call(lead, "start", {
        role: "implementer",
        task: "long 1",
        step: "Extract rate calculation",
      })
    ).id,
  );
  await settle();
  await call(impl, "plan", {
    steps: [
      {
        text: "Move rate-table loading into its own module",
        status: "completed",
      },
      { text: "Replace the three call sites", status: "in_progress" },
      { text: "Run the billing tests", status: "pending" },
    ],
  });
  const sub = String(
    (
      await call(impl, "start", {
        role: "explorer",
        task: "Find every place that reads the rate table directly",
        step: "Replace the three call sites",
      })
    ).id,
  );
  await settle();
  await call(impl, "rate", {
    id: sub,
    dimensions: { correct: 70, complete: 60, on_brief: 90, efficient: 85 },
    task_type: "code exploration",
    reason: "Found two; the third one, under scripts/, was missed",
  });
  sessions.mark(impl, { job: "working" });

  // 正等上级答权限的
  await call(lead, "start", {
    role: "implementer",
    task: "perm",
    step: "Add regression tests",
  });
  // 出错的
  const failed = String(
    (
      await call(lead, "start", {
        role: "reviewer",
        task: "Review the rate calculation change",
        step: "Review and merge",
      })
    ).id,
  );
  await settle();
  sessions.mark(failed, { job: "failed" });
  roles.ended(failed, "failed", 48_000);
  roles.ownerRate(explorer, 80);

  goals.save({
    session: lead,
    objective:
      "Rate calculation lives in its own module, behaviour unchanged, all tests pass",
    criteria: [
      { text: "All billing tests pass", command: "npm test -- billing" },
      "Rate calculation no longer reads the config table directly",
      "The billing section of the README matches the code",
    ],
    maxTurns: 20,
    maxMinutes: 120,
  });
  goals.act(lead, "pause");
}
