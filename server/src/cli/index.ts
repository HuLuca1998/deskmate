import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readEnvelope } from "../contract/api/envelope.ts";
import { describe } from "../contract/api/errors.ts";
import { parseSse } from "../contract/api/events.ts";
import { ROUTES } from "../contract/api/routes.ts";
import { resolveDeskmateHome } from "../store/home.ts";
import { HELP, parseArgs, routeLines } from "./args.ts";
import { watchJobs } from "./jobs-watch.ts";
import { runMcpBridge } from "./mcp-bridge.ts";

/**
 * 命令行 deskmate（docs/rules/15-api.md §9、adr-008、adr-014）：从 runtime.json 找到正在跑的 app，调同一套接口。
 * 只是调用方，不放业务逻辑。输出给人看的英文说明和中文提示都取自错误码表和帮助；--json 原样输出信封。
 * 退出码：0 成功；1 接口回了错误；2 连不上 app。
 */

interface Runtime {
  port: number;
  token: string;
}

/** runtime.json 在哪：优先 DESKMATE_RUNTIME，其次 DESKMATE_HOME（或 ~/.deskmate）；未显式指定 DESKMATE_HOME 时兼容旧版 userData */
function runtimePath(): string {
  if (process.env.DESKMATE_RUNTIME) return process.env.DESKMATE_RUNTIME;
  const primary = path.join(resolveDeskmateHome(process.env), "runtime.json");
  if (process.env.DESKMATE_HOME?.trim() || fs.existsSync(primary)) {
    return primary;
  }
  const legacy = path.join(
    os.homedir(),
    "Library/Application Support/Deskmate/runtime.json",
  );
  return fs.existsSync(legacy) ? legacy : primary;
}

function readRuntime(): Runtime | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(runtimePath(), "utf8")) as Record<
      string,
      unknown
    >;
    if (typeof raw.port === "number" && typeof raw.token === "string")
      return { port: raw.port, token: raw.token };
  } catch {
    // 没有这个文件：app 没开着
  }
  return undefined;
}

const offline = () => {
  console.error(`Deskmate is not running (no ${runtimePath()}).`);
  process.exit(2);
};

async function call(
  rt: Runtime,
  route: (typeof ROUTES)[keyof typeof ROUTES],
  body: unknown,
  json: boolean,
) {
  let res: Response;
  try {
    res = await fetch(`http://127.0.0.1:${rt.port}${route.path}`, {
      method: route.method,
      headers: {
        Authorization: `Bearer ${rt.token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return offline();
  }
  const envelope = readEnvelope(await res.json().catch(() => null));
  if (!envelope) return offline();
  if (json) console.log(JSON.stringify(envelope, null, 2));
  if (envelope.code !== 0) {
    if (!json) {
      const hint = describe(envelope.code)?.hint ?? envelope.msg;
      console.error(`error ${envelope.code} ${envelope.msg}: ${hint}`);
      if (envelope.params && Object.keys(envelope.params).length > 0)
        console.error(`  params: ${JSON.stringify(envelope.params)}`);
      console.error(`  traceId: ${envelope.traceId}`);
    }
    process.exit(1);
  }
  if (!json)
    console.log(
      typeof envelope.data === "object" && envelope.data !== null
        ? JSON.stringify(envelope.data, null, 2)
        : String(envelope.data ?? "ok"),
    );
}

/** 跟着推送流打印，断了就退出（码 2） */
async function follow(rt: Runtime, json: boolean) {
  const res = await fetch(
    `http://127.0.0.1:${rt.port}${ROUTES.eventsStream.path}`,
    {
      headers: { Authorization: `Bearer ${rt.token}` },
    },
  ).catch(() => undefined);
  if (!res?.body) return offline();
  if (!res.ok) {
    // app 开着但拒了（连接太多之类）：照实报，别说成「没开」
    const envelope = readEnvelope(await res.json().catch(() => null));
    const hint = envelope
      ? `${envelope.code} ${envelope.msg}: ${describe(envelope.code)?.hint ?? envelope.msg}`
      : `HTTP ${res.status}`;
    console.error(`error ${hint}`);
    process.exit(1);
  }
  let buffer = "";
  for await (const chunk of res.body as AsyncIterable<Uint8Array>) {
    const parsed = parseSse(buffer + Buffer.from(chunk).toString("utf8"));
    buffer = parsed.rest;
    for (const e of parsed.events) {
      if (json) console.log(JSON.stringify(e));
      else if (e.type !== "ping")
        console.log(
          `#${e.seq} ${e.at} ${e.type} ${JSON.stringify(e.payload).slice(0, 200)}`,
        );
    }
  }
  process.exit(2);
}

async function main() {
  const { command, json } = parseArgs(process.argv.slice(2));
  if (command.kind === "help") return console.log(HELP);
  if (command.kind === "routes") return console.log(routeLines().join("\n"));
  if (command.kind === "mcpBridge")
    return runMcpBridge(
      () => readRuntime()?.port,
      process.env.DESKMATE_MCP_TOKEN,
    );
  if (command.kind === "jobsWatch")
    return watchJobs(readRuntime, command, json);
  const rt = readRuntime();
  if (!rt) return offline();
  if (command.kind === "events") return follow(rt, json);
  return call(rt, ROUTES[command.route], command.body, json);
}

void main();
