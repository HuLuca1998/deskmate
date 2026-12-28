import assert from "node:assert/strict";
import { test } from "node:test";

/**
 * 慢的两个调用给够时间（lib/http.ts 默认 15 秒）：新建对话要等服务端拉远端、开 git 工作区；
 * 归档要等下级收尾（补评分每次最多 120 秒、最多两次）再查工作区能不能清，取消归档要重开工作区。
 * 以前都按 15 秒算：界面先弹「本机服务没在规定时间里回话」，过一会儿对话自己归档了、冒出来了。
 *
 * chat.ts 经 lib/http.ts 用到浏览器的全局对象，这里先垫上假的再载入它（所以是运行时才算出地址的 import，
 * 测试这一份 tsconfig 不带 DOM 类型）。
 */

interface ChatApi {
  createSession(projectId: string, agent: string): Promise<{ id: string }>;
  updateSession(id: string, patch: Record<string, unknown>): Promise<{ id: string }>;
}

const META = {
  id: "s1",
  projectId: "p1",
  agent: "codex",
  title: "",
  createdAt: 1,
  updatedAt: 1,
  status: "idle",
  config: [],
};

/** 每个请求：方法 路径、带的超时（毫秒） */
const calls: [string, number][] = [];
let asked = 0;

Object.assign(globalThis, {
  window: { deskmate: { getEndpoint: async () => ({ base: "http://127.0.0.1:1", token: "t".repeat(32) }) } },
});
AbortSignal.timeout = (ms: number) => {
  asked = ms;
  return new AbortController().signal;
};
globalThis.fetch = async (input, init) => {
  calls.push([`${init?.method} ${new URL(String(input)).pathname}`, asked]);
  return new Response(JSON.stringify({ code: 0, msg: "ok", data: META, traceId: "t1" }));
};

const api = (await import(new URL("./chat.ts", import.meta.url).href)) as ChatApi;

test("新建对话给 60 秒，归档、取消归档给 300 秒；别的改动照旧是默认的 15 秒", async () => {
  assert.equal((await api.createSession("p1", "codex")).id, "s1");
  await api.updateSession("s1", { archived: true });
  await api.updateSession("s1", { archived: false });
  await api.updateSession("s1", { title: "x" });
  await api.updateSession("s1", { config: { id: "model", value: "m" } });
  assert.deepEqual(calls, [
    ["POST /api/v1/sessions/createSession", 60_000],
    ["PUT /api/v1/sessions/updateSession", 300_000],
    ["PUT /api/v1/sessions/updateSession", 300_000],
    ["PUT /api/v1/sessions/updateSession", 15_000],
    ["PUT /api/v1/sessions/updateSession", 15_000],
  ]);
});
