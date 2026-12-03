import os from "node:os";
import path from "node:path";
import { resolveDeskmateHome } from "./home.ts";

/**
 * 运行形态与隔离策略（product.md 第 87 条）：
 *   - packaged：已安装的正式版（含 build-info.json），默认 ~/.deskmate、端口段 47800–47809
 *   - dev：源码开发态，默认 ~/.deskmate-dev、独立 userData（独立单实例锁）、端口段 47900–47949，
 *          默认不开灵动岛、不抢 Discord RPC（需测时显式传 --island / --discord）
 *   - shots：自查态（--shots=<dir>），不读写磁盘数据目录、临时 userData、跳过单实例锁、随机端口 0
 */

export const PROD_PORT_RANGE = { start: 47800, end: 47809 } as const;
export const DEV_PORT_RANGE = { start: 47900, end: 47949 } as const;

export type RuntimeKind = "packaged" | "dev" | "shots";

export type PortPlan =
  | { readonly kind: "exact"; readonly port: number }
  | { readonly kind: "range"; readonly start: number; readonly end: number };

export interface RuntimeMode {
  readonly kind: RuntimeKind;
  readonly shotsDir: string | undefined;
  /** 专属数据目录根路径；自查模式为 undefined */
  readonly homeDir: string | undefined;
  /** 需要覆盖的 Electron userData 路径（dev 与 shots 均与正式版彻底隔离） */
  readonly userDataDir: string | undefined;
  readonly portPlan: PortPlan;
  readonly allowIsland: boolean;
  readonly allowDiscord: boolean;
  readonly windowTitle: string;
  readonly menubarTooltip: string;
  readonly migrateLegacy: boolean;
  readonly skipSingleInstanceLock: boolean;
}

export interface RuntimeModeInput {
  readonly argv: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly packaged: boolean;
  readonly homedir?: string;
  readonly tmpdir?: string;
  readonly pid?: number;
}

export function argValue(
  argv: readonly string[],
  name: string,
): string | undefined {
  const prefix = `--${name}=`;
  return argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

/** 校验显式端口号：允许 0（系统分配随机端口）或 1024–65535 */
export function parsePort(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const n = Number(trimmed);
  if (n === 0) return 0;
  return n >= 1024 && n <= 65535 ? n : undefined;
}

export function resolveRuntimeMode(input: RuntimeModeInput): RuntimeMode {
  const homedir = input.homedir ?? os.homedir();
  const tmpdir = input.tmpdir ?? os.tmpdir();
  const pid = input.pid ?? process.pid;
  const shotsDir = argValue(input.argv, "shots");
  const kind: RuntimeKind = shotsDir
    ? "shots"
    : input.packaged
      ? "packaged"
      : "dev";

  const explicitPort =
    parsePort(argValue(input.argv, "port")) ??
    parsePort(input.env.DESKMATE_PORT);

  const portPlan: PortPlan =
    explicitPort !== undefined
      ? { kind: "exact", port: explicitPort }
      : kind === "shots"
        ? { kind: "exact", port: 0 }
        : kind === "packaged"
          ? { kind: "range", ...PROD_PORT_RANGE }
          : { kind: "range", ...DEV_PORT_RANGE };

  let homeDir: string | undefined;
  let userDataDir: string | undefined;
  if (kind === "shots") {
    homeDir = undefined;
    userDataDir = path.join(tmpdir, `deskmate-shots-${pid}`);
  } else if (kind === "packaged") {
    homeDir = resolveDeskmateHome(input.env, homedir);
    userDataDir = undefined;
  } else {
    homeDir = input.env.DESKMATE_HOME?.trim()
      ? resolveDeskmateHome(input.env, homedir)
      : path.join(homedir, ".deskmate-dev");
    userDataDir = path.join(homeDir, "electron-user-data");
  }

  const allowIsland =
    kind !== "dev" ||
    input.argv.includes("--island") ||
    input.env.DESKMATE_DEV_ISLAND === "1";

  const allowDiscord =
    kind === "packaged" ||
    (kind === "dev" &&
      (input.argv.includes("--discord") ||
        input.env.DESKMATE_DEV_DISCORD === "1"));

  const label = kind === "dev" ? "Deskmate (Dev)" : "Deskmate";

  return {
    kind,
    shotsDir,
    homeDir,
    userDataDir,
    portPlan,
    allowIsland,
    allowDiscord,
    windowTitle: label,
    menubarTooltip: label,
    migrateLegacy: kind === "packaged",
    skipSingleInstanceLock: kind === "shots",
  };
}
