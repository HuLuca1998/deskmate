import {
  arr,
  isRec,
  lit,
  type Out,
  obj,
  opt,
  type Shape,
  str,
} from "./shape.ts";

/**
 * 派遣卡片（adr-026 2026-12-15 补记，product.md 第 145 条）：内核派遣工具（agents__*、goal__*）的调用
 * 不画成裸 JSON，画成看得懂的卡片。纯数据、纯函数，server 和界面共用：
 * - 网关拿到完整结果时由 server 生成一份，记在调用上（最准，结果再长也不丢字段）；
 * - 界面在调用还没结束、或老对话里网关当时没记的时候，用同一个函数从工具名、参数、agent 报的结果现推。
 */

export const DISPATCH_ACTIONS = [
  "start",
  "report",
  "rate",
  "stop",
  "pause",
  "message",
  "answer",
  "peek",
  "list",
  "roles",
  "role_new",
  "wait",
  "goal",
] as const;
export type DispatchAction = (typeof DISPATCH_ACTIONS)[number];

/**
 * 内核工具的名字 → 卡片上的动作。名字和 chat/dispatch/tools.ts 的 T、modules/goals/text.ts 一致，
 * 那边的测试逐个核对，改名漏了这里会红。按全名认，不按前缀（插件 id 撞上 goal、agents 也不会误认）
 */
const TOOLS: Readonly<Record<string, DispatchAction>> = {
  agents__start: "start",
  agents__wait: "wait",
  agents__peek: "peek",
  agents__rate: "rate",
  agents__stop: "stop",
  agents__pause: "pause",
  agents__send: "message",
  agents__answer: "answer",
  agents__list: "list",
  agents__roles: "roles",
  agents__role_new: "role_new",
  agents__plan: "report",
  goal__get: "goal",
  goal__claim: "goal",
};

export const dispatchActionOf = (tool: string): DispatchAction | undefined =>
  Object.hasOwn(TOOLS, tool) ? TOOLS[tool] : undefined;

/**
 * 涉及某个下级、值得在对话里单独露出来的动作；其余（列角色、报计划、看一眼…）收在工具组里一行带过，
 * 免得一轮派遣十来张卡把正文淹掉
 */
const PROMINENT: ReadonlySet<DispatchAction> = new Set([
  "start",
  "wait",
  "rate",
  "message",
  "answer",
  "stop",
  "pause",
]);
export const isProminent = (a: DispatchAction): boolean => PROMINENT.has(a);

const LIMITS = {
  id: 120,
  role: 80,
  agent: 40,
  status: 40,
  text: 1_000,
} as const;
/** 卡片上一句话摘要截到多长：任务书、汇报往往很长，卡片只露开头，全文点开看原始数据 */
const CLIP = 300;
const MAX_ITEMS = 20;

/** 0–100 的分，越界夹住、小数取整；不是数字不收 */
const score: Shape<number> = (v) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.max(0, Math.min(100, Math.round(v)))
    : undefined;

/** wait 等回来的一条：哪个下级（必填，不指向下级的条目没意义）、什么结果、它最后说的话 */
const helperItem = obj({
  session: str(LIMITS.id),
  role: opt(str(LIMITS.role)),
  status: opt(str(LIMITS.status)),
  text: opt(str(LIMITS.text)),
});

export const dispatchData = obj({
  action: lit(DISPATCH_ACTIONS),
  /** 关联的下级对话 id：点开进那个子对话 */
  session: opt(str(LIMITS.id)),
  role: opt(str(LIMITS.role)),
  agent: opt(str(LIMITS.agent)),
  /** 这一路活的结果或状态（working、done、failed、needs_decision…），界面映射成徽标 */
  status: opt(str(LIMITS.status)),
  /** 一句话摘要：任务书、消息、理由、它最近说的话 */
  text: opt(str(LIMITS.text)),
  score: opt(score),
  /** wait 等回来的各路结果，一个下级一条 */
  items: opt(arr(helperItem, MAX_ITEMS)),
});
export type Dispatch = Out<typeof dispatchData>;
export type DispatchItem = Out<typeof helperItem>;

const text = (v: unknown): string | undefined =>
  typeof v === "string" && v.trim() ? v.trim() : undefined;
const finite = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;
const clip = (v: string | undefined): string | undefined =>
  v === undefined
    ? undefined
    : v.length > CLIP
      ? `${v.slice(0, CLIP - 1)}…`
      : v;

/** rate 的四个维度的均值；一个都没有回 undefined */
function dimsMean(v: unknown): number | undefined {
  if (!isRec(v)) return undefined;
  const nums = ["correct", "complete", "on_brief", "efficient"]
    .map((k) => finite(v[k]))
    .filter((x): x is number => x !== undefined);
  return nums.length
    ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length)
    : undefined;
}

/** wait 的结果 { events: [{ from, type, result, role, report, … }] } → 一个下级一条 */
function itemsOf(ok: Record<string, unknown>): DispatchItem[] | undefined {
  if (!Array.isArray(ok.events)) return undefined;
  const out: DispatchItem[] = [];
  for (const e of ok.events.slice(0, MAX_ITEMS)) {
    if (!isRec(e)) continue;
    const session = text(e.from);
    if (!session) continue;
    const item: DispatchItem = { session: session.slice(0, LIMITS.id) };
    const role = text(e.role);
    if (role) item.role = role.slice(0, LIMITS.role);
    // 交活的看结果（done/failed…），要决策、要回答的看种类
    const status = text(e.result) ?? text(e.type);
    if (status) item.status = status.slice(0, LIMITS.status);
    const said = clip(text(e.report) ?? text(e.title) ?? text(e.question));
    if (said) item.text = said;
    out.push(item);
  }
  return out;
}

/** 一句话摘要：照动作从入参或结果里取 */
function summaryOf(
  action: DispatchAction,
  args: Record<string, unknown>,
  ok: Record<string, unknown>,
): string | undefined {
  switch (action) {
    case "start":
      return text(args.task);
    case "message":
      return text(args.message);
    case "rate":
      return text(args.reason);
    case "answer":
      return text(args.decision);
    case "peek":
      return text(ok.latest);
    default:
      return undefined;
  }
}

/**
 * 一次内核派遣工具调用 → 卡片数据；不是派遣工具回 undefined。
 * ok 是成功结果解析出来的对象（还没结果、解析不了都可以传 undefined，卡片照样能画，只是少几样）
 */
export function dispatchOf(
  tool: string,
  args: Record<string, unknown>,
  ok?: unknown,
): Dispatch | undefined {
  const action = dispatchActionOf(tool);
  if (!action) return undefined;
  const o = isRec(ok) ? ok : {};
  const d: Dispatch = { action };
  // 关联哪个下级：start 是结果里新建的 id，peek 结果里也有，其余看入参的 helper id
  const session =
    action === "start" || action === "peek"
      ? (text(o.id) ?? text(args.id))
      : text(args.id);
  if (session) d.session = session.slice(0, LIMITS.id);
  // role_new 的入参没有 role，只有要建的角色名
  const role = text(args.role) ?? text(o.role) ?? text(args.name);
  if (role) d.role = role.slice(0, LIMITS.role);
  const agent = text(args.agent) ?? text(o.agent);
  if (agent) d.agent = agent.slice(0, LIMITS.agent);
  if (action === "peek") {
    const job = text(o.job);
    if (job) d.status = job.slice(0, LIMITS.status);
  }
  if (action === "rate") {
    const s = score(finite(args.score) ?? dimsMean(args.dimensions));
    if (s !== undefined) d.score = s;
  }
  const said = clip(summaryOf(action, args, o));
  if (said) d.text = said;
  if (action === "wait") {
    const items = itemsOf(o);
    if (items) d.items = items;
  }
  return d;
}
