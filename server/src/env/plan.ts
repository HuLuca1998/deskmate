import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { JobRequest, ToolId } from "../contract/environment.ts";
import { npmPackage, toolDef } from "./catalog.ts";
import { type JobSpec, runCommand } from "./jobs.ts";
import type { Fetch } from "./latest.ts";
import { installPrivateNode } from "./node-dist.ts";
import type { Found } from "./scan.ts";

/**
 * 把主人选的几项排成要跑的命令（adr-018 §4）。只算不跑：planJobs 给主人看，runJobs 用同一份去跑。
 * 装 npm 包时没有 node，就顺带先装 Deskmate 自己的 node。
 */

export interface PlanContext {
  tools: string;
  arch: string;
  fetch: Fetch;
  env: Record<string, string>;
  active(id: ToolId): Found | undefined;
  copies(id: ToolId): Found[];
}

/** 显示给主人看时，把家目录换成 ~ */
export const tilde = (p: string): string => {
  const home = os.homedir();
  return p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p;
};

const quote = (s: string): string =>
  /^[\w@%+=:,./~-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`;
export const shellLine = (file: string, args: string[]): string =>
  [file, ...args].map(quote).join(" ");

const withPath = (env: Record<string, string>, ...dirs: string[]) => ({
  ...env,
  PATH: [...dirs, env.PATH ?? ""].filter(Boolean).join(":"),
});

/** 一个 node 旁边的 npm：先看 PATH 里那个位置，再看真实路径那边 */
function npmBeside(node: Found): string | undefined {
  for (const dir of [node.dir, path.dirname(node.real)]) {
    const npm = path.join(dir, "npm");
    if (fs.existsSync(npm)) return npm;
  }
  return undefined;
}

export function planJobs(
  requests: readonly JobRequest[],
  ctx: PlanContext,
): JobSpec[] {
  const specs: JobSpec[] = [];
  const seen = new Set<string>();
  const brew = ctx.active("brew");
  let nodeJob: JobSpec | undefined;

  const newId = (tool: ToolId) => `${tool}-${randomUUID().slice(0, 8)}`;

  const privateNode = (action: "install" | "update"): JobSpec => ({
    id: newId("node"),
    tool: "node",
    action,
    command: `download nodejs.org LTS (darwin-${ctx.arch}) → ${tilde(path.join(ctx.tools, "node"))}`,
    after: [],
    run: async ({ log, signal }) => {
      await installPrivateNode({
        tools: ctx.tools,
        arch: ctx.arch,
        fetch: ctx.fetch,
        log: (l) => log(`${l}\n`),
        signal,
      });
    },
  });

  /** 装 npm 包用哪个 npm：有 node 用它旁边的；没有就排上自己装 node，装好用那个 */
  const npmFor = ():
    | { npm: string; dirs: string[]; after: string[] }
    | undefined => {
    const node = ctx.active("node");
    const npm = node ? npmBeside(node) : undefined;
    if (node && npm) return { npm, dirs: [path.dirname(npm)], after: [] };
    if (!nodeJob) {
      nodeJob = privateNode("install");
      specs.push(nodeJob);
    }
    const bin = path.join(ctx.tools, "node", "bin");
    return { npm: path.join(bin, "npm"), dirs: [bin], after: [nodeJob.id] };
  };

  const npmJob = (
    tool: ToolId,
    action: "install" | "update",
    pkg: string,
    prefix: string,
    copy?: Found,
  ): JobSpec | undefined => {
    let via: ReturnType<typeof npmFor>;
    if (copy?.prefix) {
      // 更新 npm 装的那份：用同一个前缀的 npm（nvm 每一版各有自己的 npm）
      const own = path.join(copy.prefix, "bin", "npm");
      if (fs.existsSync(own))
        via = { npm: own, dirs: [path.join(copy.prefix, "bin")], after: [] };
    }
    via ??= npmFor();
    if (!via) return undefined;
    const { npm, dirs, after } = via;
    const args = ["install", "-g", "--prefix", prefix, `${pkg}@latest`];
    return {
      id: newId(tool),
      tool,
      action,
      command: shellLine(
        tilde(npm),
        args.map((a) => (a === prefix ? tilde(a) : a)),
      ),
      after,
      // 同一个前缀同时跑两次 npm 会互相弄坏（都在改同一个 lib/node_modules 和锁文件）：排成一条队。
      // 新机器上一键「全部安装」时，两个包都只等 node，node 一装完会被同时放出来
      lane: `npm:${prefix}`,
      run: (c) =>
        runCommand(npm, args, { env: withPath(ctx.env, ...dirs), ctx: c }),
    };
  };

  const brewJob = (
    tool: ToolId,
    verb: "install" | "upgrade",
    name: string,
    cask?: boolean,
  ): JobSpec | undefined => {
    if (!brew) return undefined;
    const args = [verb, ...(cask ? ["--cask"] : []), name];
    return {
      id: newId(tool),
      tool,
      action: verb === "install" ? "install" : "update",
      command: shellLine("brew", args),
      after: [],
      lane: "brew",
      run: (c) =>
        runCommand(brew.real, args, {
          env: { ...ctx.env, NONINTERACTIVE: "1" },
          ctx: c,
        }),
    };
  };

  for (const req of requests) {
    const key = `${req.tool}:${req.action}:${req.copy ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let spec: JobSpec | undefined;
    if (req.action === "install") {
      for (const m of toolDef(req.tool).methods) {
        if (m.kind === "private-node") spec = nodeJob ?? privateNode("install");
        else if (m.kind === "npm")
          spec = npmJob(
            req.tool,
            "install",
            m.pkg,
            path.join(ctx.tools, "npm"),
          );
        else if (m.kind === "brew")
          spec = brewJob(req.tool, "install", m.name, m.cask);
        else if (m.kind === "xcode")
          spec = {
            id: newId(req.tool),
            tool: req.tool,
            action: "install",
            command: "xcode-select --install",
            after: [],
            run: (c) =>
              runCommand("/usr/bin/xcode-select", ["--install"], {
                env: ctx.env,
                ctx: c,
              }),
          };
        if (spec) break;
      }
      if (spec && spec === nodeJob) continue;
      if (spec?.tool === "node") nodeJob = spec;
    } else {
      // 指明了哪一份就只动那一份，找不到就跳过，不顺手改别的
      const copy = req.copy
        ? ctx.copies(req.tool).find((c) => c.real === req.copy)
        : ctx.active(req.tool);
      if (!copy) continue;
      const pkg = copy.pkg ?? npmPackage(req.tool);
      if (copy.source === "brew" && copy.formula)
        spec = brewJob(req.tool, "upgrade", copy.formula, copy.cask);
      else if (copy.prefix && pkg)
        spec = npmJob(req.tool, "update", pkg, copy.prefix, copy);
      else if (copy.source === "deskmate" && req.tool === "node")
        spec = privateNode("update");
      if (spec) spec = { ...spec, copy: copy.real };
    }
    if (spec) specs.push(spec);
  }
  return specs;
}
