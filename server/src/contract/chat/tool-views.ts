import { type Dispatch, dispatchData, dispatchOf } from "./dispatch-view.ts";
import {
  arr,
  bool,
  isRec,
  lit,
  type Out,
  obj,
  opt,
  type Shape,
  str,
} from "./shape.ts";

/** 挂给 agent 的网关在 mcpServers 里的名字（adr-016 §4） */
export const GATEWAY_SERVER = "deskmate";

/**
 * 工具卡片点开后画成什么（docs/adr-028-工具卡片按种类显示.md §3）。纯数据，server 和界面共用：
 * 插件交来的视图数据、MCP 结果都当 unknown 逐项查（硬规矩 4），推断规则也在这里，测试直接喂数。
 * 第一批只有 command、diff（agent 报的老样子）、receipt（改动回执，adr-027 §9.4）、json、markdown（兜底）。
 */

export const VIEW_LIMITS = {
  /** 一份视图数据、一份 MCP 结果，序列化后最多多少字 */
  data: 32_000,
  /** MCP 结果里的文字先截到这么长，给结构化的留出地方 */
  resultText: 24_000,
  summary: 80,
  text: 16_000,
  label: 40,
  changes: 12,
  change: 6_000,
} as const;

const sized =
  <T>(s: Shape<T>, max: number): Shape<T> =>
  (v) => {
    const out = s(v);
    if (out === undefined) return undefined;
    try {
      return JSON.stringify(out).length <= max ? out : undefined;
    } catch {
      return undefined;
    }
  };

/** 任意 JSON 值：能序列化、不超过上限 */
const jsonValue: Shape<unknown> = (v) => {
  if (v === undefined) return undefined;
  try {
    const s = JSON.stringify(v);
    return s !== undefined && s.length <= VIEW_LIMITS.data
      ? (JSON.parse(s) as unknown)
      : undefined;
  } catch {
    return undefined;
  }
};

const receiptChange = obj({
  label: str(VIEW_LIMITS.label),
  before: opt(str(VIEW_LIMITS.change)),
  after: opt(str(VIEW_LIMITS.change)),
});

/** 改动回执：插件改了主人的东西，界面画成带「撤回」「看改动」的卡片 */
const receipt = obj({
  /** 插件自己的回执编号：撤回时原样交回给插件 */
  id: str(120),
  title: str(VIEW_LIMITS.summary),
  scope: opt(str(VIEW_LIMITS.label)),
  changes: arr(receiptChange, VIEW_LIMITS.changes, true),
  undo: bool,
});

export const VIEW_KINDS = [
  "command",
  "diff",
  "receipt",
  "json",
  "markdown",
  "dispatch",
] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

/** 插件交来、或网关记下的视图数据（command、diff 是 agent 报的老样子，不从这里来） */
const toolViewData: Shape<
  | { kind: "receipt"; summary?: string; receipt: Out<typeof receipt> }
  | { kind: "json"; summary?: string; value: unknown }
  | { kind: "markdown"; summary?: string; text: string }
  | { kind: "dispatch"; summary?: string; dispatch: Dispatch }
> = (v) => {
  if (!isRec(v)) return undefined;
  // 摘要太长截掉，不为它整份不收
  const s =
    typeof v.summary === "string"
      ? v.summary.slice(0, VIEW_LIMITS.summary)
      : undefined;
  const withSummary = <T extends object>(x: T) =>
    s === undefined ? x : { ...x, summary: s };
  switch (v.kind) {
    case "receipt": {
      const r = receipt(v.receipt);
      return r
        ? withSummary({ kind: "receipt" as const, receipt: r })
        : undefined;
    }
    case "json": {
      const value = jsonValue(v.value);
      return value === undefined
        ? undefined
        : withSummary({ kind: "json" as const, value });
    }
    case "markdown": {
      const text = str(VIEW_LIMITS.text)(v.text);
      return text === undefined
        ? undefined
        : withSummary({ kind: "markdown" as const, text });
    }
    case "dispatch": {
      const d = dispatchData(v.dispatch);
      return d
        ? withSummary({ kind: "dispatch" as const, dispatch: d })
        : undefined;
    }
  }
  return undefined;
};

export const readToolViewData = toolViewData;
export type ToolViewData = Out<typeof toolViewData>;
export type Receipt = Out<typeof receipt>;
export type ReceiptChange = Out<typeof receiptChange>;

/** 一次 MCP 调用的结果，留给界面推断和「原始数据」看：文字拼起来，结构化的原样留着 */
const mcpResult = sized(
  obj({
    text: opt(str(VIEW_LIMITS.data)),
    structured: opt(jsonValue),
    images: opt(arr(str(200), 20)),
    error: opt(bool),
  }),
  VIEW_LIMITS.data,
);
export const readMcpResult = mcpResult;
export type McpResult = Out<typeof mcpResult>;

/** MCP 的 CallToolResult（agent 的 rawOutput、网关拿到的结果）→ 留在对话里的一份；什么都没有回 undefined */
export function mcpResultOf(raw: unknown): McpResult | undefined {
  if (!isRec(raw)) return undefined;
  const texts: string[] = [];
  const images: string[] = [];
  if (Array.isArray(raw.content))
    for (const c of raw.content) {
      if (!isRec(c)) continue;
      if (c.type === "text" && typeof c.text === "string") texts.push(c.text);
      else if (c.type === "image" && typeof c.mimeType === "string")
        images.push(c.mimeType.slice(0, 200));
      else if (c.type === "resource_link" && typeof c.uri === "string")
        texts.push(c.uri);
    }
  const out: McpResult = {};
  if (texts.length > 0) {
    const text = texts.join("\n");
    out.text =
      text.length > VIEW_LIMITS.resultText
        ? `${text.slice(0, VIEW_LIMITS.resultText - 1)}…`
        : text;
  }
  const structured = jsonValue(raw.structuredContent);
  if (structured !== undefined) out.structured = structured;
  if (images.length > 0) out.images = images.slice(0, 20);
  if (raw.isError === true) out.error = true;
  if (Object.keys(out).length === 0) return undefined;
  // 文字和结构化合起来太大：结构化的不留，文字照留（文字本身已经截过）
  if (mcpResult(out) === undefined) delete out.structured;
  return out;
}

/** 一段文字能不能当 JSON：只认对象、数组开头的，免得把数字、单词也当 JSON */
function asJson(text: string): unknown {
  const s = text.trim();
  if (!(s.startsWith("{") || s.startsWith("["))) return undefined;
  try {
    return JSON.parse(s) as unknown;
  } catch {
    return undefined;
  }
}

/** 从 MCP 结果的形状推断视图（adr-028 §4 第 2、3 步；第一批只分 json 和 markdown） */
export function inferView(result: McpResult): ToolViewData {
  if (result.structured !== undefined)
    return { kind: "json", value: result.structured };
  const text = result.text ?? "";
  const parsed = asJson(text);
  if (parsed !== undefined) {
    const value = jsonValue(parsed);
    if (value !== undefined) return { kind: "json", value };
  }
  return { kind: "markdown", text: text.slice(0, VIEW_LIMITS.text) };
}

/** 一张卡片选哪种视图要看的那几样（fold.ts 的 ToolItem 满足它） */
export interface ViewSource {
  toolKind: string;
  diffs: readonly unknown[];
  /** agent 报的是 MCP 调用；args 是规范写法的参数 */
  mcp?: { server: string; tool: string; args?: string };
  /** agent 的 rawOutput 里读出的 MCP 结果 */
  result?: McpResult;
  /** 网关记下的这次调用（配上了才有） */
  call?: {
    view?: ToolViewData;
    result?: McpResult;
    tool?: string;
    args?: string;
  };
}

export type ToolView = { kind: "command" } | { kind: "diff" } | ToolViewData;

const parseObject = (s: string | undefined): Record<string, unknown> => {
  const v = s === undefined ? undefined : asJson(s);
  return isRec(v) ? v : {};
};

/**
 * 内核派遣工具的调用：网关没给现成的卡片数据时（调用还在跑、老对话里网关当时没记）现推一份，
 * 免得跑着的、老的派遣调用画成空 json。出错的照旧走推断，让错误文字露出来
 */
function kernelDispatch(item: ViewSource): ToolView | undefined {
  const tool =
    item.call?.tool ??
    (item.mcp?.server === GATEWAY_SERVER ? item.mcp.tool : undefined);
  if (tool === undefined) return undefined;
  const result = item.call?.result ?? item.result;
  if (result?.error) return undefined;
  const ok = result?.structured ?? parseObject(result?.text);
  const d = dispatchOf(
    tool,
    parseObject(item.call?.args ?? item.mcp?.args),
    ok,
  );
  return d ? { kind: "dispatch", dispatch: d } : undefined;
}

/**
 * 按可信程度依次找（adr-028 §4）：网关记的视图 → 内核派遣工具现推的卡片 → 网关记的结果推断 →
 * agent 报的 MCP 结果推断 → agent 报的种类。都没有的 MCP 调用画成空的 json（界面显示「没有内容」），不再画成命令。
 */
export function pickView(item: ViewSource): ToolView {
  if (item.call?.view) return item.call.view;
  const kernel = kernelDispatch(item);
  if (kernel) return kernel;
  if (item.call?.result) return inferView(item.call.result);
  if (item.result) return inferView(item.result);
  if (item.mcp || item.call) return { kind: "json", value: null };
  if (item.toolKind === "execute") return { kind: "command" };
  if (item.diffs.length > 0) return { kind: "diff" };
  return { kind: "command" };
}

/** 一行上的摘要：视图给的优先 */
export const viewSummary = (v: ToolView): string | undefined =>
  "summary" in v ? v.summary : undefined;

export const MCP_CALL_STATES = ["running", "done", "failed", "denied"] as const;

/** 网关记的一次调用（adr-028 §5）：开始一条、结束同一个 id 再一条，叠的时候并起来 */
export const mcpCall = obj({
  id: str(120),
  /** 交给 agent 的那个带前缀的工具名 */
  tool: str(200),
  /** 工具的人话名字：「插件名 · 工具标题」 */
  title: opt(str(200)),
  /** 哪个插件的（插件的工具才有）：界面拿它找插件图标 */
  plugin: opt(str(120)),
  /** 参数：紧凑 JSON，键排过序，配对用 */
  args: opt(str(4_001)),
  state: lit(MCP_CALL_STATES),
  ms: opt((v) => (typeof v === "number" && v >= 0 ? Math.round(v) : undefined)),
  view: opt(toolViewData),
  result: opt(mcpResult),
});
export type McpCall = Out<typeof mcpCall>;

/** 参数的规范写法：键排序后的紧凑 JSON，网关和 agent 两边算出来一样才算同一次 */
/** 参数名像密码、令牌的：password、op_password、passphrase、secret、token、apiKey、private_key…… */
const SECRET_KEY =
  /(^|_)(pass|passwd|password|passphrase|secret|token|api_?key|private_?key|access_?key)$/;

export function isSecretKey(key: string): boolean {
  return SECRET_KEY.test(
    key
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/-/g, "_")
      .toLowerCase(),
  );
}

/**
 * 工具参数里的密码打码（product.md 第 151 条：agent 经参数传的密码不在工具卡片、审批卡、对话存盘里回显）：
 * 键名像密码的、值是非空字串的换成 "***"，别的原样。插件、agent 收到的参数不受影响，只管显示和存盘
 */
export function redactSecrets(v: unknown, depth = 0): unknown {
  if (depth > 20) return v;
  if (Array.isArray(v)) return v.map((x) => redactSecrets(x, depth + 1));
  if (!isRec(v)) return v;
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      k,
      isSecretKey(k) && typeof x === "string" && x !== ""
        ? "***"
        : redactSecrets(x, depth + 1),
    ]),
  );
}

export function canonicalArgs(v: unknown): string | undefined {
  const sort = (x: unknown): unknown =>
    Array.isArray(x)
      ? x.map(sort)
      : isRec(x)
        ? Object.fromEntries(
            Object.keys(x)
              .sort()
              .map((k) => [k, sort(x[k])]),
          )
        : x;
  try {
    const s = JSON.stringify(sort(redactSecrets(v ?? {})));
    return s.length <= 4_000 ? s : undefined;
  } catch {
    return undefined;
  }
}
