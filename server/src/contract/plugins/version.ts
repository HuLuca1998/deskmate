/**
 * 插件接口的版本与插件清单里 engines.deskmate 的比对（docs/adr-009-外来插件与热安装.md §2）。
 * 对的是「插件接口」的版本，不是 app 的版本：插件接口不兼容地变了才升主版本号。
 * 只认几种写法，够插件作者用就行，不引 semver 库：`1.2.3`、`^1.2`、`^1.2.3`、`>=1.2.3`、`*`。
 */

/** 现在这一版插件接口 */
/** 1.4.0（2026-12-02）：宿主只读系统资源采集 ctx.system 与 permissions.systemMonitor（adr-015） */
/** 1.5.0（2026-12-03）：ctx.tools 给 agent 提供工具、permissions.tools 与 contributes.mcp（adr-016） */
/** 1.6.0（2026-12-08）：按主题订阅、可见性与在场、后台和页面互通、写设置、onDispose、能力表、出错自动重启（adr-021） */
// 1.7.0（2026-12-08）：工作区只读——ctx.workspace、ctx.git、permissions.workspace、contributes.opens / launcher（adr-020 §4）
// 1.8.0（2026-12-08）：「打开」中介——ctx.open、ctx.onOpen、opens[].menu、工具调用带来处 origin（adr-022）
// 1.9.0（2026-12-09）：对话工作台的工具视图——contributes.views、opens[].view、ctx.view（adr-023）
// 1.10.0（2026-12-10）：git 只读补三样——log 能按分支看、commitFiles 列一次提交改的文件、diff 能看提交里的改动
// 1.11.0（2026-12-10）：agent 一侧补四样——开场带入 ctx.context 与 permissions.context、回执撤回 ctx.receipts、
//   装时免问 permissions.freeTools、数据配额 permissions.dataQuota；工具结果可带 view，来处带 audience（adr-027 §9、adr-028）
// 1.12.0（2026-12-11）：contributes.mcp 的 stdio 条目能写 ${plugin}（安装目录）和 keepAlive（插件开着就起）（adr-029 §3.1）
// 2.0.0（2026-12-11）：插件出沙箱（adr-030 §4）——后台是 Node 进程（stdio JSON-RPC），页面在 sandbox iframe 里经父页面转；
//   ctx 去掉 media、system、workspace、git（插件自己做），http.fetch 直连；页面加 call / handle；permissions 只剩 tools、context、freeTools、dataQuota
// 2.1.0（2026-12-14）：「打开」多一种目标 folder（文件夹：在文件树里展开选中），opens 能声明它（adr-022 补记）
// 2.2.0（2026-12-17）：页面知道自己是不是开在 macOS 客户端里——ctx.inClient()、主题里的 client、<html data-shell>；
//   访达、默认应用这些只客户端有（product.md 第 117 条），网页端不给入口（adr-030 补记）
// 2.3.0（2026-12-17）：后台加 ctx.secrets（加密存密钥）、ctx.resources（报项目资源，origin 与开场带入带 resources）；
//   清单 permissions.alwaysAsk（永远每次问的工具）（adr-032 §3.1）
// 2.4.0（2026-12-17）：页面往对话的输入框里加 @ 引用——ctx.chat.addRef（adr-033 §8）
// 3.0.0（2026-12-17）：插件改成命令、没有常驻进程（adr-034）——main 导出 commands，宿主有调用时才起进程、30 秒没人调就退；
//   activate、ctx.handle、onPresence、onMessage、media.onChange、tools.register、context.provide、receipts.handle 去掉，
//   工具和触发器（on）、命令超时（commands）静态写进清单；页面 ctx.call 跑命令，后台 ctx.emit 推给页面
// 3.1.0（2026-12-17）：页面 ctx.watchPaths 按路径订文件变化（宿主替它听，只推给它）；页面关了清掉它报的 session 状态
// 3.2.0（2026-12-24）：会话插件的视图能看对话里发生的事（adr-037 §7）——页面 ctx.chat.facts / onFacts / reveal / draft；
//   触发器 chatDeleted（主人删了对话，清按对话存的东西）
export const PLUGIN_API_VERSION = "3.2.0";

/** 新安装只接受限定主版本的版本范围。 */
export function isStrictRange(range: string): boolean {
  return /^(?:\d{1,4}\.\d{1,4}\.\d{1,4}|\^\d{1,4}\.\d{1,4}(?:\.\d{1,4})?)$/.test(
    range,
  );
}

type Triple = [number, number, number];

function parse(text: string): Triple | undefined {
  const m = /^(\d{1,4})(?:\.(\d{1,4}))?(?:\.(\d{1,4}))?$/.exec(text);
  if (!m) return undefined;
  return [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
}

function compare(a: Triple, b: Triple): number {
  for (let i = 0; i < 3; i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** 这个写法认不认识 */
export function isVersionRange(range: string): boolean {
  if (range === "*") return true;
  const body = range.startsWith("^")
    ? range.slice(1)
    : range.startsWith(">=")
      ? range.slice(2)
      : range;
  return parse(body) !== undefined;
}

/**
 * version 落不落在 range 里。`^` 照 npm 的意思：主版本号相同、不低于给的版本；
 * 主版本号是 0 时，次版本号也要相同（0.x 期间每个次版本都可能不兼容）。
 */
export function satisfiesRange(range: string, version: string): boolean {
  const v = parse(version);
  if (!v) return false;
  if (range === "*") return true;
  if (range.startsWith(">=")) {
    const min = parse(range.slice(2));
    return min !== undefined && compare(v, min) >= 0;
  }
  if (range.startsWith("^")) {
    const min = parse(range.slice(1));
    if (!min || compare(v, min) < 0 || v[0] !== min[0]) return false;
    return min[0] !== 0 || v[1] === min[1];
  }
  const exact = parse(range);
  return exact !== undefined && compare(v, exact) === 0;
}
