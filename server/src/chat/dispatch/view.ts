import { isRec } from "../../contract/chat/shape.ts";
import type {
  Dispatch,
  DispatchAction,
  ToolViewData,
} from "../../contract/chat/tool-views.ts";
import { T } from "./tools.ts";

/**
 * 从一次内核派遣工具的调用（工具名、入参、成功结果）生成「派遣」视图数据（adr-026 2026-12-15 补记）。
 * 纯函数、有测试：界面据此画人话活卡片，不再是裸 JSON。字段能从入参取的就从入参取（agent 报的，可靠），
 * 子会话 id 从 start 的结果或别的动作的入参里取。认不出的工具回 undefined（照旧走默认视图）。
 */

const ACTION: Record<string, DispatchAction> = {
  [T.start]: "start",
  [T.wait]: "wait",
  [T.peek]: "peek",
  [T.rate]: "rate",
  [T.stop]: "stop",
  [T.pause]: "pause",
  [T.send]: "message",
  [T.answer]: "answer",
  [T.list]: "list",
  [T.roles]: "roles",
  [T.roleNew]: "role_new",
  [T.plan]: "report",
};

const str = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
const num = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const clip = (v: string | undefined, max = 200): string | undefined =>
  v === undefined ? undefined : v.length > max ? `${v.slice(0, max - 1)}…` : v;

/** rate 的四个维度的均值，一个都没有回 undefined */
function dimsMean(v: unknown): number | undefined {
  if (!isRec(v)) return undefined;
  const nums = ["correct", "complete", "on_brief", "efficient"]
    .map((k) => num(v[k]))
    .filter((x): x is number => x !== undefined);
  return nums.length
    ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length)
    : undefined;
}

/** 一句话摘要：任务书开头、消息、理由——照动作从入参取 */
function textOf(
  action: DispatchAction,
  args: Record<string, unknown>,
): string | undefined {
  switch (action) {
    case "start":
      return str(args.task);
    case "message":
      return str(args.message);
    case "rate":
      return str(args.reason);
    case "answer":
      return str(args.decision);
    default:
      return undefined;
  }
}

export function dispatchView(
  name: string,
  args: Record<string, unknown>,
  ok: unknown,
): ToolViewData | undefined {
  const action: DispatchAction | undefined = name.startsWith("goal__")
    ? "goal"
    : ACTION[name];
  if (!action) return undefined;
  const o = isRec(ok) ? ok : {};
  const d: Dispatch = { action };
  // 关联子会话 id：start 从结果拿新建的 id，其余动作从入参的 helper id 拿
  const session = action === "start" ? str(o.id) : str(args.id);
  if (session) d.session = session;
  const role = str(args.role) ?? str(args.name);
  if (role) d.role = role;
  const agent = str(args.agent);
  if (agent) d.agent = agent;
  if (action === "rate") {
    const score = num(args.score) ?? dimsMean(args.dimensions);
    if (score !== undefined) d.score = score;
  }
  const text = clip(textOf(action, args));
  if (text) d.text = text;
  return { kind: "dispatch", dispatch: d };
}
