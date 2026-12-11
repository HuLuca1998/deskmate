/**
 * sdk 的 agent 那一半：工具（ctx.tools）、回执的撤回恢复（ctx.receipts）、开场带入（ctx.context）。
 * 三样都经推送流的 tools 主题收请求，答复一律 POST toolResult（adr-016、adr-027 §9）。
 * 和 sdk-runtime.ts 一样跑在插件沙箱里，由协议发到 __deskmate/sdk-agent.js；不许 import 任何东西（类型除外）。
 */

import type * as SDK from "./sdk-types.ts";

/** 工具的返回值变成 MCP 的结果；对象里带 content 的原样交（可以带 view，adr-028） */
export function toolResult(out: unknown): Record<string, unknown> {
  if (typeof out === "string")
    return { content: [{ type: "text", text: out }] };
  const r = out as { content?: unknown } | null;
  if (r && typeof r === "object" && Array.isArray(r.content))
    return r as Record<string, unknown>;
  return {
    content: [{ type: "text", text: JSON.stringify(out ?? null) }],
    ...(out !== null && typeof out === "object"
      ? { structuredContent: out }
      : {}),
  };
}

type Call = <T>(action: string, body?: unknown) => Promise<T>;
type Es = InstanceType<SDK.PageGlobals["EventSource"]>;

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/** 跑一个处理函数，成败都交回；连接断了的失败由重连兜底 */
function answer(call: Call, callId: string, run: () => unknown): void {
  Promise.resolve()
    .then(run)
    .then(
      (out) => call("toolResult", { callId, result: toolResult(out) }),
      (err: unknown) => call("toolResult", { callId, error: message(err) }),
    )
    .catch(() => {});
}

/** main：只有后台（宿主页面）答；changed：登记变了，要重算订阅主题 */
export function createAgentSide(
  es: Es,
  call: Call,
  main: boolean,
  changed: () => void,
) {
  const runs = new Map<string, SDK.PluginToolSpec["run"]>();
  let receiptFn: SDK.ReceiptHandler | undefined;
  let contextFn: SDK.ContextProvider | undefined;
  const refuse = (callId: string, error: string) => {
    if (main) void call("toolResult", { callId, error }).catch(() => {});
  };

  es.addEventListener("tool.call", (e) => {
    const ev = JSON.parse(e.data) as SDK.SdkToolCall;
    const run = runs.get(ev.name);
    // 后台刚重载、还没重新登记：马上说不认识，别让 agent 干等到超时
    if (!run) return refuse(ev.callId, `Unknown tool: ${ev.name}`);
    const args =
      typeof ev.args === "object" && ev.args !== null
        ? (ev.args as Record<string, unknown>)
        : {};
    answer(call, ev.callId, () =>
      run(args, ev.origin ? { origin: ev.origin } : {}),
    );
  });
  es.addEventListener("receipt.call", (e) => {
    const ev = JSON.parse(e.data) as SDK.SdkReceiptCall;
    const fn = receiptFn;
    if (!fn) return refuse(ev.callId, "This plugin cannot undo changes.");
    answer(call, ev.callId, async () => {
      await fn({ action: ev.action, receipt: ev.receipt });
      return "ok";
    });
  });
  es.addEventListener("context.call", (e) => {
    const ev = JSON.parse(e.data) as SDK.SdkContextCall;
    const fn = contextFn;
    if (!fn) return refuse(ev.callId, "No context.");
    answer(call, ev.callId, async () => {
      const out = await fn(ev.request);
      return {
        content: [{ type: "text", text: out?.text ?? "" }],
        structuredContent: { items: out?.items ?? [] },
      };
    });
  });

  return {
    /** 要不要订 tools 主题 */
    active: () =>
      main && (runs.size > 0 || receiptFn !== undefined || !!contextFn),
    tools: {
      register: async (tools: SDK.PluginToolSpec[]) => {
        runs.clear();
        for (const t of tools) runs.set(t.name, t.run);
        changed();
        await call("registerTools", {
          tools: tools.map(({ run: _run, ...spec }) => spec),
        });
      },
    },
    receipts: {
      handle: (fn: SDK.ReceiptHandler) => {
        receiptFn = fn;
        changed();
        return () => {
          if (receiptFn === fn) receiptFn = undefined;
          changed();
        };
      },
    },
    context: {
      provide: (fn: SDK.ContextProvider) => {
        contextFn = fn;
        changed();
        return () => {
          if (contextFn === fn) contextFn = undefined;
          changed();
        };
      },
    },
  };
}
