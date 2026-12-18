import { ROUTES, type RouteName } from "../contract/api/routes.ts";

/**
 * 命令行的参数（docs/rules/15-api.md §9）：deskmate <资源> <动作> [参数] [--json]。
 * 只把一行参数变成「调哪个接口、带什么」，不发请求，测试直接喂。
 * 命令行的输出一律英文（和错误码表的说明一致，docs/rules/15-api.md §9）。
 */
export type Command =
  | { kind: "call"; route: RouteName; body?: unknown }
  | { kind: "events" }
  | { kind: "mcpBridge" }
  /** 外部管理者盯自己的活单（adr-036 §7.3）：tail 一直跟，wait 等到一条就退 */
  | {
      kind: "jobsWatch";
      manager: string;
      after?: number;
      once: boolean;
      timeoutS?: number;
    }
  | { kind: "routes" }
  | { kind: "help" };

export interface Parsed {
  command: Command;
  json: boolean;
}

/** key=value 的值：true/false/数字照类型，别的当字符串 */
function value(raw: string): unknown {
  if (raw === "true") return true;
  if (raw === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(raw)) return Number(raw);
  return raw;
}

/** a.b.c=v 一串 → { a: { b: { c: v } } } */
export function patchFrom(
  pairs: readonly string[],
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    if (at <= 0) return undefined;
    const keys = pair.slice(0, at).split(".");
    if (keys.some((k) => !/^[a-zA-Z][a-zA-Z0-9]*$/.test(k))) return undefined;
    let node = out;
    keys.slice(0, -1).forEach((k) => {
      node[k] = typeof node[k] === "object" && node[k] !== null ? node[k] : {};
      node = node[k] as Record<string, unknown>;
    });
    node[keys.at(-1) as string] = value(pair.slice(at + 1));
  }
  return pairs.length > 0 ? out : undefined;
}

export function parseArgs(argv: readonly string[]): Parsed {
  const json = argv.includes("--json");
  const [resource, action, ...rest] = argv.filter((a) => a !== "--json");
  const call = (route: RouteName, body?: unknown): Parsed => ({
    command: { kind: "call", route, body },
    json,
  });
  switch (`${resource ?? ""} ${action ?? ""}`.trim()) {
    case "status":
      return call("appGetInfo");
    case "settings get":
      return call("settingsGet");
    case "settings set": {
      const patch = patchFrom(rest);
      return patch
        ? call("settingsUpdate", patch)
        : { command: { kind: "help" }, json };
    }
    case "update state":
      return call("updateGetState");
    case "update check":
      return call("updateCheck");
    case "update apply":
      return call("updateApply");
    case "update pause":
      return call("updatePause");
    case "update discard":
      return call("updateDiscard");
    case "open settings":
      return call("uiOpenSettings", rest[0] ? { tab: rest[0] } : {});
    case "pins list":
      return call("pinsList");
    case "pins pin":
    case "pins unpin":
      return rest[0]
        ? call(action === "pin" ? "pinsPin" : "pinsUnpin", { panel: rest[0] })
        : { command: { kind: "help" }, json };
    case "permissions list":
      return call("permissionsList");
    case "permissions require":
    case "permissions request":
      return rest[0]
        ? call(
            action === "require" ? "permissionsRequire" : "permissionsRequest",
            { id: rest[0] },
          )
        : { command: { kind: "help" }, json };
    case "mcp list":
      return call("mcpList");
    case "mcp mount":
      return call("mcpCreateMount", {
        label: rest[0] ?? "cli",
        readonly: rest.includes("--readonly"),
      });
    case "jobs list":
      return call("jobsGetState");
    case "jobs tail":
    case "jobs wait": {
      const flag = (name: string) => {
        const i = rest.indexOf(name);
        return i >= 0 ? rest[i + 1] : undefined;
      };
      const manager = flag("--manager");
      const after = flag("--after");
      const timeout = flag("--timeout");
      if (!manager) return { command: { kind: "help" }, json };
      return {
        command: {
          kind: "jobsWatch",
          manager,
          once: action === "wait",
          ...(after !== undefined && /^\d+$/.test(after)
            ? { after: Number(after) }
            : {}),
          ...(timeout !== undefined && /^\d+$/.test(timeout)
            ? { timeoutS: Number(timeout) }
            : {}),
        },
        json,
      };
    }
    case "mcp-bridge":
      return { command: { kind: "mcpBridge" }, json };
    case "events":
      return { command: { kind: "events" }, json };
    case "routes":
      return { command: { kind: "routes" }, json };
    default:
      return { command: { kind: "help" }, json };
  }
}

export const HELP = `deskmate <resource> <action> [args] [--json]

  status                         is the app running, which version, whose machine
  settings get                   current settings
  settings set a.b=value [...]   change settings, e.g. settings set appearance.mode=dark
  update state | check           update status / check now
  update apply | pause | discard download and install / pause / drop the download
  open settings [tab]            ask the app to open settings (look / about)
  pins list | pins pin <panel> | pins unpin <panel>
                                 pin a panel to the desktop as a small window, or bring it back
  permissions list | require <id> | request <id>
                                 system permissions; require pops the request dialog if missing
  mcp list                       MCP servers and tools the owner manages (adr-016)
  mcp mount [label] [--readonly] issue an MCP gateway mount for one agent session
  mcp-bridge                     stdio MCP server that relays to the gateway (token in DESKMATE_MCP_TOKEN)
  jobs list                      outside-manager connections and their jobs (adr-036)
  jobs tail --manager <id> [--after <seq>]
                                 one line per event that needs the manager; run it as a background monitor
  jobs wait --manager <id> [--after <seq>] [--timeout <s>]
                                 print the next such event(s) and exit
  events                         follow the push stream, Ctrl-C to stop
  routes                         list every API route

  --json   print the reply envelope as is (for scripts and AI tools)
  exit codes: 0 ok; 1 the API returned an error; 2 cannot reach the app (not running, or no runtime.json)`;

/** routes 的输出：一行一个接口 */
export function routeLines(): string[] {
  return Object.entries(ROUTES).map(
    ([name, r]) => `${r.method.padEnd(6)} ${r.path}  (${name})`,
  );
}
