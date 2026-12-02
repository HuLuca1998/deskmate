/**
 * 灵动岛宠物联动协议（docs/adr-013-宠物接口与动作系统.md）：
 * 插件发来的活动态/瞬时反应、主进程仲裁后推给灵动岛的展示状态、以及每个插件的联动开关，
 * 都在这里定义形状并逐项检查（硬规矩 4）。
 */
import type { PetEventEntry } from "./plugins/manifest.ts";

export const PET_ACTIVITIES = [
  "vibing",
  "working",
  "waiting",
  "sleeping",
  "error",
] as const;
export type PetActivityState = (typeof PET_ACTIVITIES)[number];

export const PET_POSTURES = ["roam", "perch"] as const;
export type PetPosture = (typeof PET_POSTURES)[number];

export const PET_TEMPOS = ["slow", "normal", "fast"] as const;
export type PetTempo = (typeof PET_TEMPOS)[number];

export const PET_REACTIONS = [
  "notify",
  "celebrate",
  "hop",
  "wave",
  "curious",
  "error",
] as const;
export type PetReactionKind = (typeof PET_REACTIONS)[number];

export const PET_MOODS = ["info", "ok", "warn", "danger"] as const;
export type PetMood = (typeof PET_MOODS)[number];

export const PET_ACTION_TYPES = ["openPanel", "openDesktop"] as const;
export type PetActionType = (typeof PET_ACTION_TYPES)[number];

export interface PetActionTarget {
  type: PetActionType;
  target: string;
}

export interface PetActivityInput {
  event: string;
  state: PetActivityState;
  posture: PetPosture;
  tempo: PetTempo;
  bubble?: string;
  action?: PetActionTarget;
}

export interface PetReactionInput {
  event: string;
  kind: PetReactionKind;
  mood: PetMood;
  bubble?: string;
  durationMs: number;
  action?: PetActionTarget;
}

export interface PetActivityView {
  plugin: string;
  event: string;
  state: PetActivityState;
  posture: PetPosture;
  tempo: PetTempo;
  bubble?: string;
  action?: PetActionTarget;
}

export interface PetReactionView {
  seq: number;
  plugin: string;
  event: string;
  kind: PetReactionKind;
  mood: PetMood;
  bubble?: string;
  durationMs: number;
  action?: PetActionTarget;
}

export interface PetPresentation {
  activity: PetActivityView | null;
  reaction: PetReactionView | null;
}

export interface PetLinkagePrefs {
  enabled: boolean;
  events: Record<string, boolean>;
}

export const EMPTY_PET_PRESENTATION: PetPresentation = {
  activity: null,
  reaction: null,
};

const ID = /^[a-z][a-z0-9-]{0,31}$/;
const PLUGIN = /^[a-z][a-z0-9-]{1,31}$/;
const BUBBLE_MAX = 24;
const REACT_MIN_MS = 800;
const REACT_MAX_MS = 8_000;
const REACT_DEFAULT_MS = 3_000;

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function readBubble(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, BUBBLE_MAX);
}

export function readPetActionTarget(raw: unknown): PetActionTarget | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const type = PET_ACTION_TYPES.find((t) => t === r.type);
  if (!type || typeof r.target !== "string" || !ID.test(r.target))
    return undefined;
  return { type, target: r.target };
}

function readEventId(raw: unknown): string {
  return typeof raw === "string" && ID.test(raw) ? raw : "default";
}

export function readPetActivityInput(
  raw: unknown,
): PetActivityInput | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const state = PET_ACTIVITIES.find((s) => s === r.state);
  if (!state) return undefined;
  const posture =
    PET_POSTURES.find((p) => p === r.posture) ??
    (state === "vibing" ? "perch" : "roam");
  const tempo = PET_TEMPOS.find((t) => t === r.tempo) ?? "normal";
  const bubble = readBubble(r.bubble);
  const action =
    r.action === undefined ? undefined : readPetActionTarget(r.action);
  if (r.action !== undefined && !action) return undefined;
  return {
    event: readEventId(r.event),
    state,
    posture,
    tempo,
    ...(bubble ? { bubble } : {}),
    ...(action ? { action } : {}),
  };
}

export function readPetReactionInput(
  raw: unknown,
): PetReactionInput | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const kind = PET_REACTIONS.find((k) => k === r.kind);
  if (!kind) return undefined;
  const mood =
    PET_MOODS.find((m) => m === r.mood) ??
    (kind === "error"
      ? "danger"
      : kind === "celebrate"
        ? "ok"
        : kind === "curious"
          ? "warn"
          : "info");
  const bubble = readBubble(r.bubble);
  const rawDuration =
    typeof r.durationMs === "number" && Number.isFinite(r.durationMs)
      ? Math.round(r.durationMs)
      : REACT_DEFAULT_MS;
  const durationMs = Math.min(
    REACT_MAX_MS,
    Math.max(REACT_MIN_MS, rawDuration),
  );
  const action =
    r.action === undefined ? undefined : readPetActionTarget(r.action);
  if (r.action !== undefined && !action) return undefined;
  return {
    event: readEventId(r.event),
    kind,
    mood,
    durationMs,
    ...(bubble ? { bubble } : {}),
    ...(action ? { action } : {}),
  };
}

export function readPetPresentation(raw: unknown): PetPresentation | undefined {
  const r = record(raw);
  if (!r) return undefined;
  let activity: PetActivityView | null = null;
  if (r.activity !== null && r.activity !== undefined) {
    const a = record(r.activity);
    const parsed = readPetActivityInput(a);
    if (!a || !parsed || typeof a.plugin !== "string" || !PLUGIN.test(a.plugin))
      return undefined;
    activity = { plugin: a.plugin, ...parsed };
  }
  let reaction: PetReactionView | null = null;
  if (r.reaction !== null && r.reaction !== undefined) {
    const x = record(r.reaction);
    const parsed = readPetReactionInput(x);
    if (
      !x ||
      !parsed ||
      typeof x.plugin !== "string" ||
      !PLUGIN.test(x.plugin) ||
      typeof x.seq !== "number" ||
      !Number.isInteger(x.seq) ||
      x.seq < 1
    ) {
      return undefined;
    }
    reaction = { seq: x.seq, plugin: x.plugin, ...parsed };
  }
  return { activity, reaction };
}

/** 结合插件清单里声明的联动事件列表，得出当前生效的开关（缺的补默认值，不认识的丢掉） */
export function resolvePetLinkage(
  declared: readonly PetEventEntry[],
  raw: unknown,
): PetLinkagePrefs {
  const r = record(raw);
  const enabled = typeof r?.enabled === "boolean" ? r.enabled : true;
  const rawEvents = record(r?.events);
  const events: Record<string, boolean> = {};
  for (const entry of declared) {
    const v = rawEvents?.[entry.id];
    events[entry.id] = typeof v === "boolean" ? v : entry.default;
  }
  return { enabled, events };
}

/** 按局部补丁更新某插件的宠物联动开关；忽略未声明的事件键 */
export function patchPetLinkage(
  declared: readonly PetEventEntry[],
  current: PetLinkagePrefs,
  raw: unknown,
): PetLinkagePrefs | undefined {
  const r = record(raw);
  if (!r) return undefined;
  const enabled = typeof r.enabled === "boolean" ? r.enabled : current.enabled;
  const events: Record<string, boolean> = { ...current.events };
  const patchEvents = record(r.events);
  if (patchEvents) {
    for (const entry of declared) {
      const v = patchEvents[entry.id];
      if (typeof v === "boolean") events[entry.id] = v;
    }
  }
  return resolvePetLinkage(declared, { enabled, events });
}

export function readPetLinkage(raw: unknown): PetLinkagePrefs | undefined {
  const r = record(raw);
  if (!r || typeof r.enabled !== "boolean") return undefined;
  const rawEvents = record(r.events) ?? {};
  const events: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(rawEvents)) {
    if (ID.test(k) && typeof v === "boolean") events[k] = v;
  }
  return { enabled: r.enabled, events };
}
