import fs from "node:fs";
import path from "node:path";
import type { ToolId } from "../contract/environment.ts";

/**
 * 依赖表（adr-018 §2）：一项一行。加一家 agent 就在这里加一行，bin 和它适配文件里的 command 一样。
 * 装法按优先级排，挑第一个能用的（§4）。
 */

export type InstallMethod =
  /** 从 nodejs.org 下 LTS，校验后解到 Deskmate 的工具目录 */
  | { kind: "private-node" }
  /** 用一个 node 的 npm 装到 Deskmate 的工具目录（--prefix），不碰全局 */
  | { kind: "npm"; pkg: string }
  | { kind: "brew"; name: string; cask?: boolean }
  /** 弹系统自己的命令行工具安装框 */
  | { kind: "xcode" }
  /** 要密码的：交给「终端」，主人自己看着跑 */
  | { kind: "terminal"; command: string };

export interface ToolDef {
  id: ToolId;
  bin: string;
  needs?: ToolId[];
  methods: InstallMethod[];
  link: string;
  /** 要登录的：怎么看登没登、在终端里跑什么去登 */
  login?: {
    check(env: Record<string, string>, home: string): boolean;
    args: string[];
  };
}

/** codex 的登录状态：auth.json 里有 API key 或登录令牌 */
function codexLoggedIn(env: Record<string, string>, home: string): boolean {
  const dir = env.CODEX_HOME || path.join(home, ".codex");
  try {
    const raw: unknown = JSON.parse(
      fs.readFileSync(path.join(dir, "auth.json"), "utf8"),
    );
    if (typeof raw !== "object" || raw === null) return false;
    const r = raw as Record<string, unknown>;
    return (
      (typeof r.OPENAI_API_KEY === "string" && r.OPENAI_API_KEY.length > 0) ||
      Boolean(r.tokens)
    );
  } catch {
    return Boolean(env.OPENAI_API_KEY);
  }
}

const BREW_INSTALL =
  '/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"';

export const CATALOG: readonly ToolDef[] = [
  {
    id: "brew",
    bin: "brew",
    methods: [{ kind: "terminal", command: BREW_INSTALL }],
    link: "https://brew.sh",
  },
  {
    id: "node",
    bin: "node",
    methods: [{ kind: "private-node" }],
    link: "https://nodejs.org",
  },
  {
    id: "git",
    bin: "git",
    methods: [{ kind: "xcode" }],
    link: "https://git-scm.com/downloads/mac",
  },
  {
    id: "codexAcp",
    bin: "codex-acp",
    needs: ["node"],
    methods: [{ kind: "npm", pkg: "@agentclientprotocol/codex-acp" }],
    link: "https://www.npmjs.com/package/@agentclientprotocol/codex-acp",
  },
  {
    id: "codex",
    bin: "codex",
    needs: ["node"],
    methods: [{ kind: "npm", pkg: "@openai/codex" }],
    link: "https://www.npmjs.com/package/@openai/codex",
    login: { check: codexLoggedIn, args: ["login"] },
  },
  {
    id: "agy",
    bin: "agy",
    methods: [{ kind: "brew", name: "antigravity-cli", cask: true }],
    link: "https://antigravity.google",
  },
  {
    id: "mediaControl",
    bin: "media-control",
    methods: [{ kind: "brew", name: "media-control" }],
    link: "https://github.com/ungive/media-control",
  },
  {
    id: "uv",
    bin: "uvx",
    methods: [{ kind: "brew", name: "uv" }],
    link: "https://docs.astral.sh/uv/",
  },
];

export function toolDef(id: ToolId): ToolDef {
  const def = CATALOG.find((d) => d.id === id);
  if (!def) throw new Error(`unknown tool ${id}`);
  return def;
}

/** npm 包的名字（更新 npm 装的那份时，包名从真实路径认，这里是没认出来时的后备） */
export function npmPackage(id: ToolId): string | undefined {
  for (const m of toolDef(id).methods) if (m.kind === "npm") return m.pkg;
  return undefined;
}
