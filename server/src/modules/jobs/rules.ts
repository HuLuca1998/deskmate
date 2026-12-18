import fs from "node:fs";
import path from "node:path";
import type { Perms } from "./model.ts";

/**
 * 规则模板（adr-036 §9.3）：项目仓库里 `.deskmate/rules/<code>.md` 一个文件一份。开头几行是声明：
 *
 *   ---
 *   title: 离线开发 / 修复
 *   requires: network=false, browser=false, commit=agent
 *   ---
 *
 * 正文是给子 agent 的规矩。派活时 Deskmate 查模板要求的和权限字段对不对得上，对不上回 E_RULE_CONFLICT；
 * 权限那几句由字段生成，模板正文只写字段表达不了的。
 */

export interface RuleSet {
  code: string;
  title: string;
  requires: Partial<Record<keyof Perms, string>>;
  body: string;
}

const DIR = [".deskmate", "rules"];
const CODE = /^[a-z0-9][a-z0-9_-]{0,40}$/i;
const KEYS = ["tier", "network", "browser", "commit", "push"] as const;

export function listRules(project: string): RuleSet[] {
  const dir = path.join(project, ...DIR);
  let names: string[] = [];
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith(".md"));
  } catch {
    return [];
  }
  const out: RuleSet[] = [];
  for (const name of names.slice(0, 50)) {
    const code = name.slice(0, -3);
    if (!CODE.test(code)) continue;
    let text = "";
    try {
      text = fs.readFileSync(path.join(dir, name), "utf8").slice(0, 40_000);
    } catch {
      continue;
    }
    out.push(parseRule(code, text));
  }
  return out;
}

export function parseRule(code: string, text: string): RuleSet {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  const head = m?.[1] ?? "";
  const body = (m ? (m[2] ?? "") : text).trim();
  let title = code;
  const requires: RuleSet["requires"] = {};
  for (const l of head.split("\n")) {
    const [k, ...rest] = l.split(":");
    const v = rest.join(":").trim();
    if (k?.trim() === "title" && v) title = v.slice(0, 200);
    if (k?.trim() === "requires")
      for (const pair of v.split(",")) {
        const [key, val] = pair.split("=").map((x) => x.trim());
        const known = KEYS.find((x) => x === key);
        if (known && val) requires[known] = val;
      }
  }
  return { code, title, requires, body };
}

/** 模板要求的和字段对不对得上；回每一条冲突 */
export function conflicts(perms: Perms, sets: RuleSet[]): string[] {
  const out: string[] = [];
  const seen = new Map<string, { value: string; code: string }>();
  for (const s of sets)
    for (const [key, want] of Object.entries(s.requires)) {
      const have = String(perms[key as keyof Perms]);
      if (have !== want)
        out.push(
          `rule set ${s.code} requires ${key}=${want}, but permissions.${key} is ${have}`,
        );
      const before = seen.get(key);
      if (before && before.value !== want)
        out.push(
          `rule sets ${before.code} and ${s.code} disagree on ${key} (${before.value} vs ${want})`,
        );
      seen.set(key, { value: want, code: s.code });
    }
  return out;
}
