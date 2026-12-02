import fs from "node:fs";
import path from "node:path";
import {
  MANIFEST_FILE,
  type ManifestResult,
  readManifest,
} from "../contract/plugins/manifest.ts";
import { readRef, readSource } from "../contract/plugins/source.ts";

/**
 * 装在磁盘上的插件：用户数据目录下 plugins/<id>/ 是一份 git 检出，
 * plugins-v1.json 记着每个插件从哪来、装的哪个提交、开没开（docs/adr-009-外来插件与热安装.md §4）。
 */

export interface InstalledRecord {
  id: string;
  source: string;
  ref?: string;
  commit: string;
  enabled: boolean;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** 存盘读回来的记录：逐项检查，坏的丢掉，id 重复的只留第一个 */
export function readRecords(raw: unknown): InstalledRecord[] {
  const list = record(raw)?.plugins;
  if (!Array.isArray(list)) return [];
  const out: InstalledRecord[] = [];
  for (const item of list) {
    const r = record(item);
    if (!r) continue;
    const ok =
      typeof r.id === "string" &&
      /^[a-z][a-z0-9-]{1,31}$/.test(r.id) &&
      // 存盘读回来也当外来数据：地址和 tag 照装的时候一样查
      readSource(r.source) === r.source &&
      typeof r.commit === "string" &&
      /^[0-9a-f]{40}$/.test(r.commit) &&
      typeof r.enabled === "boolean" &&
      (r.ref === undefined || readRef(r.ref) === r.ref);
    if (!ok || out.some((x) => x.id === r.id)) continue;
    out.push({
      id: r.id as string,
      source: r.source as string,
      ...(typeof r.ref === "string" ? { ref: r.ref } : {}),
      commit: r.commit as string,
      enabled: r.enabled as boolean,
    });
  }
  return out;
}

/** 卸载时留下了数据的插件和它当时的来源（plugins-v1.json 的 kept） */
export function readKept(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const list = record(raw)?.kept;
  if (!Array.isArray(list)) return out;
  for (const item of list) {
    const r = record(item);
    if (
      r &&
      typeof r.id === "string" &&
      /^[a-z][a-z0-9-]{1,31}$/.test(r.id) &&
      typeof r.source === "string"
    ) {
      out.set(r.id, r.source);
    }
  }
  return out;
}

/** 清单最多多大：正常几 KB；几十 MB 的清单会卡住主进程，原样还要跟着推送出去 */
export const MANIFEST_MAX_BYTES = 64 * 1024;
/** 插件仓库根目录默认配置文件名（docs/rules/16-plugins.md §3） */
export const DEFAULT_SETTINGS_FILE = "setting.json";

/** 读一个检出目录里的清单：原样（交给界面再查）和规整后的（自己用）都要 */
export function loadManifest(dir: string): {
  raw: unknown;
  result: ManifestResult;
} {
  let raw: unknown = null;
  try {
    const file = path.join(dir, MANIFEST_FILE);
    // lstat：清单本身是符号链接（指到外面）也不读
    const st = fs.lstatSync(file);
    if (st.isFile() && st.size <= MANIFEST_MAX_BYTES) {
      raw = JSON.parse(fs.readFileSync(file, "utf8"));
    }
  } catch {
    // 没有清单或不是 JSON：交给 readManifest 判成不合格
  }
  return { raw, result: readManifest(raw) };
}

/**
 * 读插件仓库根目录的默认配置 setting.json（docs/adr-014 §2.3、16-plugins §3）。
 * 当作外部不可信数据（硬规矩 4）：拒绝符号链接、限制 64 KB、只收普通 JSON 对象，具体键值交给字段校验器筛。
 */
export function loadDefaultSettings(
  dir: string,
): Record<string, unknown> | undefined {
  try {
    const file = path.join(dir, DEFAULT_SETTINGS_FILE);
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > MANIFEST_MAX_BYTES) return undefined;
    return record(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return undefined;
  }
}

/**
 * 插件目录里的一个文件的真实路径；跳出这个插件目录（.. 或符号链接指到外面）的回 undefined。
 * 插件仓库是外人的，里面放一个指向 ~/.ssh 的符号链接，页面就能把私钥读走。
 */
export function resolveInside(
  root: string,
  relative: string,
): string | undefined {
  const target = path.resolve(root, `.${path.posix.sep}${relative}`);
  if (target !== root && !target.startsWith(root + path.sep)) return undefined;
  try {
    const real = fs.realpathSync(target);
    const realRoot = fs.realpathSync(root);
    return real === realRoot || real.startsWith(realRoot + path.sep)
      ? real
      : undefined;
  } catch {
    return undefined;
  }
}
