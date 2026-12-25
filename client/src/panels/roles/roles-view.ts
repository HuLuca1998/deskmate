import { type AgentCatalog, effortOf, modelOptionOf } from "../../../../server/src/contract/chat/agents.ts";
import { type ConfigStats, ROLE_CODE, type RoleCall, scoreOf } from "../../../../server/src/contract/chat/roles.ts";
import type { ConfigOption } from "../../../../server/src/contract/chat/views.ts";
import type { ConfigWords } from "../chat/chat-panels.ts";

/**
 * 子代理菜单的纯逻辑（adr-026 §3.9）：分数色档、配置项键值翻译、草稿校验、配置统计筛选与调用倒序。
 * 不依赖 React，便于单测直接覆盖。
 */

export type RolesTab = "roles" | "configs" | "calls" | "jobs";
export type ScoreTone = "ok" | "warn" | "destructive" | "muted";

/** 分数对应的语义色档：≥85 绿，≥65 橙，<65 红，未评灰 */
export function scoreTone(score: number | undefined): ScoreTone {
  if (score === undefined) return "muted";
  if (score >= 85) return "ok";
  if (score >= 65) return "warn";
  return "destructive";
}

const SCORE_CLASS: Record<ScoreTone, string> = {
  ok: "bg-ok-soft text-ok ring-ok-border",
  warn: "bg-warn-soft text-warn ring-warn-border",
  destructive: "bg-destructive-soft text-destructive ring-destructive-border",
  muted: "bg-secondary text-muted-foreground ring-border",
};

/** 分数徽标的底、字、描边三个类 */
export const scoreClass = (score: number | undefined): string => SCORE_CLASS[scoreTone(score)];

export interface ChosenChip {
  key: string;
  label: string;
  valueLabel: string;
}

/**
 * 把角色或调用记录里的 chosen（配置项 id → 值）翻译成界面可读标签：
 * 优先从该 agent 的模型表里找对应的 option 与 choice 名称，找不到的退回原始键值，不丢信息。
 */
export function formatChosenEntries(
  chosen: Readonly<Record<string, string>>,
  catalog: AgentCatalog | undefined,
  words: ConfigWords,
): ChosenChip[] {
  const entries = Object.entries(chosen);
  if (entries.length === 0) return [];
  const options = new Map<string, ConfigOption>();
  if (catalog) {
    for (const o of catalog.options) options.set(o.id, o);
    const modelOpt = modelOptionOf(catalog.options);
    const chosenModel = modelOpt ? (chosen[modelOpt.id] ?? modelOpt.value) : undefined;
    if (chosenModel) {
      const eff = effortOf(catalog, chosenModel);
      if (eff) options.set(eff.id, eff);
    }
    for (const e of catalog.efforts) {
      if (e.option && !options.has(e.option.id)) options.set(e.option.id, e.option);
    }
  }
  const rank = (key: string) => {
    const cat = options.get(key)?.category;
    if (cat === "model" || key === "model") return 0;
    if (cat === "thought_level" || key.includes("thought") || key.includes("effort")) return 1;
    if (cat === "mode" || key === "mode") return 2;
    return 3;
  };
  return entries
    .sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => {
      const opt: ConfigOption = options.get(key) ?? {
        id: key,
        name: key,
        category: key,
        value,
        choices: [],
      };
      return { key, label: words.name(opt), valueLabel: words.value(opt, value) };
    });
}

/** 解析主人输入的 0–100 整数分；空串、小数、越界都回 undefined */
export function parseScoreInput(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^\d{1,3}$/.test(trimmed)) return undefined;
  return scoreOf(Number(trimmed));
}

export interface RoleDraftCheck {
  ok: boolean;
  codeError: boolean;
  /** 新建时填的代码已经有角色在用（存下去会把那个角色盖掉） */
  codeTaken: boolean;
}

/** 校验新建/编辑角色表单：名称必填且 ≤100；新建时代码可留空（由后端生成），填了必须符合 ROLE_CODE */
export function validateRoleDraft(
  name: string,
  code: string,
  editing: boolean,
  taken: readonly string[] = [],
): RoleDraftCheck {
  const trimmedName = name.trim();
  const trimmedCode = code.trim();
  const codeError = !editing && trimmedCode.length > 0 && !ROLE_CODE.test(trimmedCode);
  const codeTaken = !editing && trimmedCode.length > 0 && taken.includes(trimmedCode);
  return {
    ok: trimmedName.length > 0 && trimmedName.length <= 100 && !codeError && !codeTaken,
    codeError,
    codeTaken,
  };
}

/** 角色表单里现在填着的东西 */
export interface RoleFormFields {
  name: string;
  code: string;
  agent: string;
  chosen: Readonly<Record<string, string>>;
  scenes: readonly string[];
  /** 场景输入框里还没按回车加进去的那半句 */
  sceneInput: string;
  intro: string;
}

/**
 * 表单和打开时比，主人动过没有。动过的，关之前要先问一句：介绍最长 4000 字，手滑按一下 Esc 就全没了（06-ui §1.1「东西不悄悄丢」）。
 * initial 是 null 表示新建（打开时全是空的，agent 是 codex）
 */
export function roleFormDirty(
  now: RoleFormFields,
  initial: Pick<RoleFormFields, "name" | "code" | "agent" | "chosen" | "scenes" | "intro"> | null,
): boolean {
  const was = initial ?? { name: "", code: "", agent: "codex", chosen: {}, scenes: [], intro: "" };
  if (now.name !== was.name || now.code !== was.code || now.agent !== was.agent || now.intro !== was.intro) return true;
  if (now.sceneInput.trim() !== "") return true;
  if (now.scenes.length !== was.scenes.length || now.scenes.some((s, i) => s !== was.scenes[i])) return true;
  const a = Object.keys(now.chosen);
  const b = Object.keys(was.chosen);
  return a.length !== b.length || a.some((k) => now.chosen[k] !== was.chosen[k]);
}

/** 提取配置统计里出现过的所有任务类型（去重排序，不含 undefined） */
export function uniqueTaskTypes(configs: readonly ConfigStats[]): string[] {
  const set = new Set<string>();
  for (const c of configs) if (c.taskType) set.add(c.taskType);
  return [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** 按 agent 与任务类型筛选配置统计；"__unclassified__" 专筛没写任务类型的行 */
export const UNCLASSIFIED_TASK = "__unclassified__";

export function filterConfigStats(
  configs: readonly ConfigStats[],
  agent: string | undefined,
  taskType: string | undefined,
): ConfigStats[] {
  return configs.filter((c) => {
    if (agent && c.agent !== agent) return false;
    if (taskType === UNCLASSIFIED_TASK) return c.taskType === undefined;
    if (taskType && c.taskType !== taskType) return false;
    return true;
  });
}

/** 调用记录按时间倒序（最近的在前；不改原数组） */
export function recentCallsDescending(calls: readonly RoleCall[]): RoleCall[] {
  return [...calls].reverse();
}

/** 计算单次调用持续分钟数（一位小数）；未结束回 undefined */
export function callMinutes(call: Pick<RoleCall, "startedAt" | "endedAt">): number | undefined {
  if (call.endedAt === undefined) return undefined;
  const mins = Math.max(0, call.endedAt - call.startedAt) / 60_000;
  return Math.round(mins * 10) / 10;
}
