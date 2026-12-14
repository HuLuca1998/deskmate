import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCore } from "./core/create.ts";
import { RUNTIME_FILE } from "./http/runtime-file.ts";
import { readBuildInfo } from "./modules/update/build-info.ts";
import type { GitRunner } from "./plugins/git.ts";
import { argValue, resolveRuntimeMode } from "./store/runtime-mode.ts";

/**
 * 纯 Node 入口（adr-030 §3）：不带 Electron 起整个 Deskmate，界面在浏览器里。局域网部署、开发、测试都用它。
 *
 *   node server/src/serve.ts               开发态：~/.deskmate-dev、端口 47900 起，只听本机
 *   node server/src/serve.ts --lan         同上，再让局域网里的设备连（听 0.0.0.0，令牌照样要）
 *   node server/src/serve.ts --test        无头自查：临时目录、随机端口、假 agent、预置示例数据，什么都不碰主人的
 *     DESKMATE_AGENTS=real                 --test 时对话换成主人装的真 codex、agy（用主人的额度）
 *     --seed=team,media         --test 时多放几样示例（testing/seed.ts；media 是假的正在播放；
 *                               update / update-full 是假发布页，有一版新的，小更新 / 完整更新）
 *     --plugin=<插件仓库目录>              --test 时把本机的插件仓库装上（可写多个；make plugin-check 用）
 *   --home=<目录> --port=<端口> --web=<界面目录>
 *
 * 起好打一行 READY <地址>（令牌在 # 后面）。SIGINT、SIGTERM 收干净再退：插件、agent、MCP 子进程都关掉，runtime.json 删掉。
 */

const argv = process.argv.slice(2);
const test = argv.includes("--test");
const here = import.meta.dirname;
const appPath = path.resolve(here, "..");
const build = readBuildInfo(appPath, process.env);
const mode = resolveRuntimeMode({
  argv,
  env: process.env,
  packaged: build.packaged,
});

/** 一行给开发者看的，不是界面文字：英文、不进词条 */
function die(line: string): never {
  console.error(line);
  process.exit(1);
}

function versionOf(dir: string): string {
  for (const d of [dir, path.join(dir, "server")]) {
    try {
      const pkg = JSON.parse(
        fs.readFileSync(path.join(d, "package.json"), "utf8"),
      ) as { version?: unknown };
      if (typeof pkg.version === "string") return pkg.version;
    } catch {
      // 换下一个
    }
  }
  return "0.0.0";
}

function webDir(): string | undefined {
  const asked = argValue(argv, "web");
  const candidates = asked
    ? [path.resolve(asked)]
    : [path.join(here, "../../build/client"), path.join(here, "../client")];
  return candidates.find((d) => fs.existsSync(path.join(d, "index.html")));
}

/** 同一个数据目录上已经有一个在跑（正式版或别的 serve）：不起第二个，免得两边一起写存盘 */
function holder(home: string): number | undefined {
  try {
    const raw = JSON.parse(
      fs.readFileSync(path.join(home, RUNTIME_FILE), "utf8"),
    ) as { pid?: unknown };
    if (typeof raw.pid !== "number" || raw.pid === process.pid)
      return undefined;
    process.kill(raw.pid, 0);
    return raw.pid;
  } catch {
    return undefined;
  }
}

const web = webDir();
if (!web) die("client not built: no index.html found; run make build");
const scratch = test
  ? fs.mkdtempSync(path.join(os.tmpdir(), "deskmate-serve-"))
  : undefined;
const homeDir = scratch
  ? path.join(scratch, "home")
  : (argValue(argv, "home") ?? mode.homeDir);
if (!homeDir) die("no home directory");
const busy = holder(homeDir);
if (busy) die(`another Deskmate (pid ${busy}) is using ${homeDir}`);

const real = process.env.DESKMATE_AGENTS === "real";
let fakeLaunch: Parameters<typeof createCore>[0]["fakeLaunch"];
let git: GitRunner | undefined;
let environment: Parameters<typeof createCore>[0]["environment"];
if (scratch) {
  const { writeCodexSample } = await import("./testing/codex-sample.ts");
  // Codex 设置页读写的是样例，不碰主人的 ~/.codex（真 agent 自己照旧读主人的配置）
  process.env.DESKMATE_CODEX_HOME = writeCodexSample(
    path.join(scratch, "codex-sample"),
  );
  if (!real) {
    fakeLaunch = (await import("./testing/chat-agent.ts")).fakeChatLaunch;
    // 环境换成替身：不扫本机，界面上每样依赖都是缺的
    environment = (await import("./testing/environment-double.ts"))
      .memoryEnvironment;
  }
  // 「取仓库」就是把本地目录拷过去：插件自查装本机的插件仓库
  git = {
    clone: async (source, _ref, dest) => {
      // 开发用的东西不拷：插件装的时候本来就不跑 npm install（adr-009 §2）
      const skip = new Set(["node_modules", ".git", "tmp"]);
      fs.cpSync(source, dest, {
        recursive: true,
        filter: (from) => !skip.has(path.basename(from)) || from === source,
      });
      return "0".repeat(40);
    },
  };
}

// --seed=update / update-full：假发布页，「关于与更新」里有一版新的（小更新 / 完整更新）
const seedList = (
  argValue(argv, "seed") ??
  process.env.DESKMATE_SEED ??
  ""
).split(",");
const updateKind = seedList.includes("update-full")
  ? "full"
  : seedList.includes("update")
    ? "patch"
    : undefined;
const fakeUpdate =
  scratch && updateKind
    ? await (await import("./testing/update-double.ts")).fakeUpdateRelease(
        scratch,
        updateKind,
      )
    : undefined;

const core = await createCore({
  version: versionOf(appPath),
  build: fakeUpdate?.build ?? build,
  ...(fakeUpdate ? { updateBundle: fakeUpdate.bundle } : {}),
  homeDir,
  port: test
    ? { kind: "exact", port: Number(argValue(argv, "port") ?? 0) }
    : mode.portPlan,
  ...(argv.includes("--lan") ? { listenHost: "0.0.0.0" } : {}),
  webDir: web,
  mode: test ? "test" : "normal",
  dev: !build.packaged,
  log: (line) => console.error(line),
  exit: (code) => {
    if (scratch) fs.rmSync(scratch, { recursive: true, force: true });
    process.exit(code);
  },
  ...(fakeLaunch ? { fakeLaunch } : {}),
  ...(git ? { git } : {}),
  ...(environment ? { environment } : {}),
  ...(scratch &&
  (argValue(argv, "seed") ?? process.env.DESKMATE_SEED ?? "")
    .split(",")
    .includes("media")
    ? {
        mediaTool: (await import("./testing/media-double.ts")).fakeMediaTool(),
      }
    : {}),
});

if (scratch) {
  const { seedDemo } = await import("./testing/seed.ts");
  await seedDemo(core.services, core.events, {
    seed: argValue(argv, "seed") ?? process.env.DESKMATE_SEED ?? "",
    real,
    plugins: argv
      .filter((a) => a.startsWith("--plugin="))
      .map((a) => path.resolve(a.slice("--plugin=".length))),
  });
}
core.start();
console.log(`READY ${core.endpoint.base}/#token=${core.endpoint.token}`);

const stop = () => void core.shutdown(0);
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
// 没接住的异常：记一行，照样收干净再退
process.on("uncaughtException", (err) => {
  console.error("DESKMATE_FAILED", err);
  void core.shutdown(1);
});
