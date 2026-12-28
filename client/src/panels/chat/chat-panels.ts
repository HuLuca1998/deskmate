import { COMPACT_KEY } from "../../../../server/src/contract/chat/compact.ts";
import type { FormValue, PlanEntry } from "../../../../server/src/contract/chat/events.ts";
import { type ChatItem, type ToolItem, toolSettled } from "../../../../server/src/contract/chat/fold.ts";
import type { FormField } from "../../../../server/src/contract/chat/form.ts";
import type { ConfigOption, SessionStatus } from "../../../../server/src/contract/chat/views.ts";
import type { Translate } from "../../i18n/use-t.ts";
import { diffLines as lcsLines } from "./line-diff.ts";

/** 对话面板的纯逻辑（不引 React，有测试）：面板 id 是 `chat:<对话 id>`，以及时间、路径、工具组摘要这些显示用的推导 */

const PREFIX = "chat:";
export const chatPanelId = (sessionId: string) => `${PREFIX}${sessionId}`;
export const isChatPanelId = (id: string) => id.startsWith(PREFIX) && id.length > PREFIX.length;
export const sessionIdFromPanel = (id: string) => (isChatPanelId(id) ? id.slice(PREFIX.length) : undefined);

/** 存下来的 dockview 版面里的对话面板：重启后先放行，对话清单到了再收掉已删的 */
export function savedChatPanels(raw: unknown): string[] {
  const panels = (raw as { panels?: unknown } | null)?.panels;
  return typeof panels === "object" && panels !== null && !Array.isArray(panels)
    ? Object.keys(panels).filter(isChatPanelId)
    : [];
}

/** 离底不到这么多就算在底上 */
export const NEAR_BOTTOM = 48;
interface ScrollBox {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}
interface FollowOptions {
  /** 正在收起折叠面板或内容高度刚缩小（浏览器把 scrollTop 往回夹，不是主人往上翻） */
  layoutShrinking?: boolean;
  /** 本帧有主人主动往上滚的输入（滚轮 / 触摸 / 按键 / 拖滚动条），即便正在收起也要立刻松开 */
  userScrollUp?: boolean;
}
/**
 * 滚动后还跟不跟着底：到底了就跟；主人往上翻了才不跟；别的（内容在长、程序拉到底晚到一帧的滚动事件、
 * 或流式输出期间收起折叠卡片导致浏览器把 scrollTop 夹回）照旧。
 * 只看「离底多远」会在卡片展开、流式输出长得快时误判成主人翻走了。
 */
export function keepFollowing(following: boolean, lastTop: number, box: ScrollBox, opts?: FollowOptions): boolean {
  if (box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_BOTTOM) return true;
  if (box.scrollTop < lastTop) {
    if (opts?.layoutShrinking && !opts.userScrollUp) return following;
    return false;
  }
  return following;
}

/**
 * 这一轮在不在跑：以服务端的实时状态为准（agent 进程真在跑、或在等主人答复）。
 * 记录里的 turnStart 只作参考：app 重启、进程被关时那一轮可能没记下结束，不能凭它一直显示「工作中」。
 * 正在启动时看记录：发了话正在起进程算在跑；刚新建、还没说话的不算
 */
export function turnBusy(status: SessionStatus, recordOpen: boolean): boolean {
  if (status === "running" || status === "waiting") return true;
  return status === "starting" && recordOpen;
}

type PlanItem = Extract<ChatItem, { kind: "plan" }>;

/**
 * 钉在输入框上方的计划：这一轮还在跑、这一轮发过计划（fold 的 plan 只指这一轮的）。
 * 钉着的那张对话里先不画，一轮结束就回到对话里原来的位置
 */
export function pinnedPlan(
  folded: { items: readonly ChatItem[]; plan?: number } | undefined,
  busy: boolean,
): PlanItem | undefined {
  if (!busy || folded?.plan === undefined) return undefined;
  const item = folded.items[folded.plan];
  return item?.kind === "plan" && item.entries.length > 0 ? item : undefined;
}

/** 计划的进度：做完几项；眼下这项是正在做的那项，没标正在做就取第一项没做完的 */
export function planProgress(entries: readonly PlanEntry[]) {
  const done = entries.filter((e) => e.status === "completed").length;
  const current = entries.find((e) => e.status === "in_progress") ?? entries.find((e) => e.status !== "completed");
  return { done, total: entries.length, current };
}

/** 侧栏对话右侧的短时间：刚刚 / 5m / 3h / 2d */
export function relativeTime(
  at: number,
  now: number,
): { key: "justNow" | "minutes" | "hours" | "days"; count: number } {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  if (min < 1) return { key: "justNow", count: 0 };
  if (min < 60) return { key: "minutes", count: min };
  return min < 1440 ? { key: "hours", count: Math.floor(min / 60) } : { key: "days", count: Math.floor(min / 1440) };
}

/** 用时：不到一秒回 undefined（「思考了 0 秒」没意义），否则给词条当参数 */
export function duration(ms: number): { minutes: number; seconds: number } | undefined {
  const total = Math.round(ms / 1000);
  return total < 1 ? undefined : { minutes: Math.floor(total / 60), seconds: total % 60 };
}

/** 项目里的文件显示相对路径（agent 常给绝对路径） */
export function relPath(path: string, root: string | undefined): string {
  if (!root) return path;
  const base = root.endsWith("/") ? root : `${root}/`;
  return path.startsWith(base) ? path.slice(base.length) : path;
}

/** 标题、命令里出现的项目路径都去掉（「Read file '/Users/…/app/src/a.ts'」→「Read file 'src/a.ts'」） */
export function stripRoot(text: string, root: string | undefined): string {
  if (!root) return text;
  const base = root.endsWith("/") ? root : `${root}/`;
  return text.replaceAll(base, "");
}

/**
 * 改动的行数：逐行对齐着数（tool-views 的 diffLines，先剥公共前后缀再做 LCS，太长时退回整段删了又加）。
 * 以前只去公共前后缀：一个文件改了头尾两处，中间没动的几百行全算成删了又加，工具行上的 +480 −478 不是真的改动量
 */
export function diffStat(old: string | null, neu: string): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lcsLines(old ?? "", neu)) {
    if (l.kind === "add") added++;
    else if (l.kind === "del") removed++;
  }
  // 空文件切出来是一行空的：老文件没有内容时新文件有几行就是加了几行
  if (!old) return { added: neu.split("\n").length, removed: 0 };
  return { added, removed };
}

/**
 * 一处改动的行数，记住算过的：同一处改动的新旧全文各有几十 KB，工具卡、组头每次重画都要用，
 * 一组里有二十次编辑、旁边一条命令在流输出时，不记就是每 100ms 把几 MB 字符串重新切一遍。
 * 改动对象在叠事件时没变就是同一个，拿它当键；对象没人用了这条记录跟着被回收。
 */
const stats = new WeakMap<object, { added: number; removed: number }>();
export function statOf(diff: { old: string | null; new: string }): { added: number; removed: number } {
  let stat = stats.get(diff);
  if (!stat) {
    stat = diffStat(diff.old, diff.new);
    stats.set(diff, stat);
  }
  return stat;
}

type DiffLineKind = "ctx" | "add" | "del";
/** 两处改动之间没动的行太多时，中间收成这一行 */
export const DIFF_GAP = "⋯";
/**
 * 一处改动画成几行（工具卡里看改动用）：只露改了的那几段，每段前后各带 context 行原样的，
 * 段与段之间没动的行多了就收成一行 ⋯（一次改同一个文件好几处是常事）。逐行对齐和 diffStat 用同一套。
 * start 是第一行在新文件里的行号（从 1 起）；有删掉的行、有 ⋯ 时后面的行号只是大概。
 */
export function diffLines(
  old: string | null,
  neu: string,
  context = 3,
): { start: number; lines: string[]; kinds: DiffLineKind[] } {
  // 文件末尾的换行不算一行（不然每处改动底下都多一行空的）
  const trim = (x: string) => (x.endsWith("\n") ? x.slice(0, -1) : x);
  if (!old) {
    const b = trim(neu).split("\n");
    return { start: 1, lines: b, kinds: b.map(() => "add") };
  }
  const all = lcsLines(trim(old), trim(neu));
  const first = all.findIndex((l) => l.kind !== "same");
  if (first < 0) return { start: 1, lines: [], kinds: [] };
  let last = all.length - 1;
  while (last > first && all[last]?.kind === "same") last--;
  const from = Math.max(0, first - context);
  const until = Math.min(all.length, last + 1 + context);
  const lines: string[] = [];
  const kinds: DiffLineKind[] = [];
  for (let i = from; i < until; i++) {
    const l = all[i];
    if (!l) continue;
    if (l.kind !== "same") {
      lines.push(l.text);
      kinds.push(l.kind);
      continue;
    }
    // 一串没动的行：离改动近的 context 行留着，中间的收成一行
    let run = i;
    while (run < until && all[run]?.kind === "same") run++;
    const inner = i >= first && run <= last + 1;
    if (inner && run - i > context * 2 + 1) {
      for (let k = i; k < i + context; k++) lines.push(all[k]?.text ?? "");
      lines.push(DIFF_GAP);
      for (let k = run - context; k < run; k++) lines.push(all[k]?.text ?? "");
      for (let k = 0; k < context * 2 + 1; k++) kinds.push("ctx");
    } else
      for (let k = i; k < run; k++) {
        lines.push(all[k]?.text ?? "");
        kinds.push("ctx");
      }
    i = run - 1;
  }
  // 前面原样的行在新旧文件里行号一样
  return { start: from + 1, lines, kinds };
}

/** 权限卡还没答的那些工具调用：它们在等人点头，不在跑。值是等谁——主人，还是上级 agent（交给上级答的卡） */
export function waitingToolIds(items: readonly ChatItem[]): ReadonlyMap<string, "owner" | "lead"> {
  const ids = new Map<string, "owner" | "lead">();
  for (const it of items)
    if (it.kind === "ask" && it.state === "pending" && it.ask.toolId)
      ids.set(it.ask.toolId, it.routed ? "lead" : "owner");
  return ids;
}

const READS = new Set(["read", "search", "fetch"]);

/**
 * 一组工具调用的一行摘要：全是命令 → 命令，全是读、搜 → 查看，别的 → 工具；
 * 正在跑的那条的标题、失败几条、改了几个文件和增删行数。
 */
export function toolsSummary(tools: readonly ToolItem[]) {
  const label = tools.every((t) => t.toolKind === "execute")
    ? "commands"
    : tools.every((t) => READS.has(t.toolKind))
      ? "reads"
      : "tools";
  let added = 0;
  let removed = 0;
  const files = new Set<string>();
  for (const t of tools)
    for (const d of t.diffs) {
      const s = statOf(d);
      added += s.added;
      removed += s.removed;
      files.add(d.path);
    }
  return {
    label,
    count: tools.length,
    current: tools.findLast((t) => !toolSettled(t)),
    failed: tools.filter((t) => t.status === "failed" || (t.exit !== undefined && t.exit !== 0)).length,
    files: files.size,
    added,
    removed,
  } as const;
}

const ORDER: Record<string, number> = { model: 0, mode: 1, thought_level: 2 };
/**
 * 能按词条翻的值：codex 的三档模式（acpp adr-001 实测）和思考深度；
 * 模型名、别的 agent 不认识的值照 agent 的原文
 */
const VALUES = new Set(["read-only", "agent", "agent-full-access", "minimal", "low", "medium", "high", "xhigh"]);

/** agent 的配置项名字和取值怎么显示（codex 只给英文，界面跟着主人选的语言） */
export interface ConfigWords {
  name(option: ConfigOption): string;
  value(option: ConfigOption, value: string): string;
}

export const configWords = (t: Translate): ConfigWords => ({
  name: (o) =>
    o.category === COMPACT_KEY
      ? t("chat:compact.title")
      : o.category !== undefined && Object.hasOwn(ORDER, o.category)
        ? t(`chat:config.${o.category}`)
        : o.name,
  value: (o, v) =>
    o.category === COMPACT_KEY
      ? t("chat:compact.at", { n: tokens(Number(v)) })
      : (o.category === "mode" || o.category === "thought_level") && VALUES.has(v)
        ? t(`chat:config.value.${v}`)
        : (o.choices.find((c) => c.value === v)?.name ?? v),
});

/**
 * 权限按钮的字：按种类翻成主人的语言；同一种出现不止一个时（比如作用域不同的两个「总是允许」）
 * 翻出来一模一样看不出区别，用 agent 的原话
 */
export function permLabel(o: { kind: string; name: string }, all: readonly { kind: string }[], t: Translate): string {
  return all.filter((x) => x.kind === o.kind).length > 1 ? o.name : t(`chat:perm.${o.kind}`);
}

/** 输入框下的配置项：模型、模式、思考深度在前；别的带上名字（只写「Off」看不出是什么） */
export function configPills(
  options: readonly ConfigOption[],
  words: ConfigWords,
): { option: ConfigOption; label: string; prefix?: string; extra: boolean }[] {
  return options
    .map((option, i) => ({
      option,
      i,
      rank: Object.hasOwn(ORDER, option.category ?? "") ? (ORDER[option.category ?? ""] ?? 9) : 9,
    }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .map(({ option, rank }) => {
      const value = words.value(option, option.value);
      // 「高」「低」单看不知道说的是什么，推理强度前面带上名字（照 AI Elements Model Selector 的「Effort Medium」）
      if (option.category === "thought_level")
        return { option, label: value, prefix: words.name(option), extra: false };
      // 不认识的（codex 的 Fast mode、Collaboration mode……）收进「更多设置」一颗钮里，底下一排只留模型、模式、推理强度
      return rank < 9
        ? { option, label: value, extra: false }
        : { option, label: `${option.name} · ${value}`, extra: true };
    });
}

/** 上下文用量：32.4k / 200k，和百分比 */
export function tokens(n: number): string {
  if (n >= 1e6) return `${Number((n / 1e6).toFixed(1))}M`;
  return n >= 1e3 ? `${Number((n / 1e3).toFixed(n >= 1e5 ? 0 : 1))}k` : String(Math.round(Math.max(0, n)));
}
export const percent = (used: number, size: number) =>
  size > 0 ? Math.max(0, Math.min(100, Math.round((used / size) * 100))) : 0;

// ---- 提问表单 ----

/** 表单里正在填的：数字也先按文字存，提交时才换 */
export type Draft = Record<string, string | boolean | string[]>;

/** 一道题现在的值：没动过就用 agent 给的默认值 */
export function draftValue(f: FormField, draft: Draft): string | boolean | string[] {
  const v = draft[f.name] ?? f.default;
  if (v === undefined) return f.type === "multi" ? [] : f.type === "boolean" ? false : "";
  return typeof v === "number" ? String(v) : v;
}

/** 补充文字框露不露：codex 选了「None of the above」才露；agy 的一直能填 */
export function showsNote(f: FormField, draft: Draft): boolean {
  if (f.other === undefined) return false;
  if (f.otherOption === undefined) return true;
  const v = draftValue(f, draft);
  return Array.isArray(v) ? v.includes(f.otherOption) : v === f.otherOption;
}

/** 填好的表单 → 交回去的答复；必填没填、超出范围回 undefined（提交按钮灰着） */
export function formAnswer(fields: readonly FormField[], draft: Draft): Record<string, FormValue> | undefined {
  const out: Record<string, FormValue> = {};
  const within = (n: number, f: FormField) =>
    (f.min === undefined || n >= f.min) && (f.max === undefined || n <= f.max);
  for (const f of fields) {
    if (f.noteFor) continue;
    const v = draftValue(f, draft);
    if (f.type === "boolean") out[f.name] = v === true;
    else if (Array.isArray(v)) {
      if ((f.required && v.length === 0) || (v.length > 0 && !within(v.length, f))) return undefined;
      if (v.length > 0 || f.required) out[f.name] = v;
    } else if (typeof v === "string") {
      const s = f.type === "text" ? v : v.trim();
      if (!s.trim()) {
        if (f.required) return undefined;
        continue;
      }
      if (f.type === "number") {
        const n = Number(s);
        if (!Number.isFinite(n) || !within(n, f)) return undefined;
        out[f.name] = n;
      } else if (f.type === "text" && !within(s.length, f)) return undefined;
      else out[f.name] = s;
    }
    const note = f.other && showsNote(f, draft) ? draft[f.other] : undefined;
    if (f.other && typeof note === "string" && note.trim()) out[f.other] = note.trim();
  }
  return out;
}

/** 一道题现在为什么交不了：没填、不是数字、太少 / 太小、太多 / 太大（n 是那条线） */
export interface FormProblem {
  name: string;
  title: string;
  kind: "required" | "number" | "min" | "max";
  n?: number;
}

/**
 * 表单现在交不了的原因，一题最多一条（和 formAnswer 判的是同一套）。
 * 以前提交钮只是灰着：三道题里有一道必填没填、数字填出了范围，主人不知道缺哪道、错在哪
 */
export function formProblems(fields: readonly FormField[], draft: Draft): FormProblem[] {
  const out: FormProblem[] = [];
  const range = (f: FormField, n: number): FormProblem | undefined =>
    f.min !== undefined && n < f.min
      ? { name: f.name, title: f.title, kind: "min", n: f.min }
      : f.max !== undefined && n > f.max
        ? { name: f.name, title: f.title, kind: "max", n: f.max }
        : undefined;
  for (const f of fields) {
    if (f.noteFor || f.type === "boolean") continue;
    const v = draftValue(f, draft);
    const size = Array.isArray(v) ? v.length : typeof v === "string" ? v.trim().length : 0;
    if (size === 0) {
      if (f.required) out.push({ name: f.name, title: f.title, kind: "required" });
      continue;
    }
    let bad: FormProblem | undefined;
    if (Array.isArray(v)) bad = range(f, v.length);
    else if (f.type === "number") {
      const n = Number(String(v).trim());
      bad = Number.isFinite(n) ? range(f, n) : { name: f.name, title: f.title, kind: "number" };
    } else if (f.type === "text") bad = range(f, String(v).length);
    if (bad) out.push(bad);
  }
  return out;
}

/** 答完收成一行：每题选了什么 */
export function formSummary(
  fields: readonly FormField[],
  content: Record<string, FormValue> | undefined,
  words: { yes: string; no: string; sep: string },
): string {
  const label = (f: FormField, v: string) => f.options.find((o) => o.value === v)?.label ?? v;
  const parts: string[] = [];
  for (const f of fields) {
    const v = content?.[f.name];
    if (f.noteFor || v === undefined) continue;
    if (typeof v === "boolean") parts.push(`${f.title} ${v ? words.yes : words.no}`);
    else if (Array.isArray(v)) parts.push(v.map((x) => label(f, x)).join(words.sep));
    else parts.push(f.secret ? "••••" : label(f, String(v)));
    const note = f.other ? content?.[f.other] : undefined;
    if (typeof note === "string") parts.push(note);
  }
  return parts.filter(Boolean).join(" · ");
}

/** 主人发的消息算不算长：超过 12 行或 900 字就先收起（找茬 C09：粘 120 行日志，气泡高 5800px） */
const LONG_MESSAGE_LINES = 12;
export function longMessage(text: string): { lines: number; long: boolean } {
  const lines = text.split("\n").length;
  return { lines, long: lines > LONG_MESSAGE_LINES || text.length > 900 };
}

/**
 * 哪几段正文是「一轮回答的最后一段」：底下挂「复制」「重试」（AI Elements 的 Message Actions）。
 * 后面紧跟主人的话，或是最后一条且这一轮不跑了，才算说完。值是这一轮主人说的那条（「重试」带着原话和附件再发一遍；
 * 对话开头没有主人的话时为 undefined）。
 * 没正常结束的一轮（被停下、出错、一个字没回）收在它那条 stop 上：「重试」挂在那一行，前面那段正文只留「复制」
 */
export function replyEnds<T extends { kind: string; key: string; steer?: true }>(
  items: readonly T[],
  running: boolean,
): Map<string, T | undefined> {
  const out = new Map<string, T | undefined>();
  let lastText: string | undefined;
  let question: T | undefined;
  for (const it of items) {
    // 引导进这一轮的那句不是新的一问：这一轮还没说完，它前面那段正文不就此挂上「复制」「重试」
    if (it.kind === "user" && it.steer) continue;
    if (it.kind === "user" || it.kind === "notice") {
      if (lastText) out.set(lastText, question);
      lastText = undefined;
      // Deskmate 的通知叫起来的那一轮（下级交活之类）没有主人的原话可重发：不挂「重试」，不然发出去的是更早那句
      question = it.kind === "user" ? it : undefined;
    } else if (it.kind === "stop") {
      if (lastText) out.set(lastText, undefined);
      lastText = undefined;
      out.set(it.key, question);
    } else if (it.kind === "text") lastText = it.key;
  }
  if (lastText && !running) out.set(lastText, question);
  return out;
}

/** 出错那一行的标题里最多放这么长的细节，再长的截断、全文在下面展开 */
const ERROR_HEAD = 200;

/**
 * 对话里出错的那一行怎么摆。词条有的带 {{detail}}（「agent 没能启动或回应：{{detail}}」），事件里细节是单独一项：
 * 标题里填细节的第一行，一眼看得到原因；细节没在标题里露全（词条不带它、有好几行、被截了）才给下面能展开的全文。
 * say 是「拿细节填词条」（t(键, { detail })）。没有细节时词条末尾剩下的冒号去掉，不把半句话露给主人
 */
export function errorLine(
  say: (detail: string) => string,
  detail: string | undefined,
): { title: string; more: boolean } {
  const all = detail?.trim() ?? "";
  const first = all.split("\n")[0]?.trim() ?? "";
  const head = first.length > ERROR_HEAD ? `${first.slice(0, ERROR_HEAD - 1)}…` : first;
  const title = head ? say(head) : say("").replace(/\s*[\uFF1A:]\s*$/, "");
  return { title, more: all !== "" && !(head === all && title.includes(head)) };
}

/**
 * 紧跟在出错提示后面的那些「这一轮出错了」（stop 是 error）：上面那条已经说了怎么回事，
 * 这一行不再重复一句话，只留「重试」
 */
export function stopsAfterError(items: readonly { kind: string; key: string; stop?: string }[]): Set<string> {
  const out = new Set<string>();
  for (const [i, it] of items.entries())
    if (it.kind === "stop" && it.stop === "error" && items[i - 1]?.kind === "error") out.add(it.key);
  return out;
}

/** 上一轮是出错收场的（agent 报错、进程退了）：最后一条是那一轮留下的 stop，原因是 error */
export function turnFailed(items: readonly { kind: string; stop?: string }[] | undefined): boolean {
  const last = items?.at(-1);
  return last?.kind === "stop" && last.stop === "error";
}

/** 正文整段拿回 Markdown 原文（复制用） */
export function blocksSource(chunks: readonly string[]): string {
  return chunks
    .map((c) => c.replace(/\s+$/, ""))
    .filter(Boolean)
    .join("\n\n");
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: 要认的就是终端的颜色控制符（ESC 开头）
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/**
 * 还在跑、而且输出已经长到被截掉了开头的命令（开头是 …）：这时不上色，颜色控制符去掉，按纯文本画。
 * 截头之后每来一段，整份输出对上色的那一层来说都是「全新的一份」（开头变了），会每 100ms 把六万多字重新切词、整块重画，
 * 卡的正是命令在跑、主人盯着看的时候。跑完了再照常上一次色。不是这种情况回 undefined（照原来的画）
 */
export function plainWhileFlooding(output: string, running: boolean): string | undefined {
  if (!running || !output.startsWith("…")) return undefined;
  return output.replace(ANSI, "");
}
