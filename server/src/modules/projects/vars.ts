import type { ProjectVar } from "../../contract/chat/views.ts";
import type { JsonFile } from "../../store/json-file.ts";
import type { Vault } from "../mcp/secrets.ts";

/**
 * 项目环境变量的值（adr-031 §2）：经 Vault 加密，另存一份，按项目 id、变量名分。
 * 像 GitHub 仓库密钥：填进来以后只在起 agent 进程那一刻解开，接口不往外给（product.md 第 147 条）。
 */
export class VarValues {
  private readonly file: JsonFile;
  private readonly vault: Vault;
  private sealed: Record<string, Record<string, string>>;

  /** 值其实是明文存的（没有钥匙串） */
  get plain(): boolean {
    return this.vault.plain === true;
  }

  constructor(file: JsonFile, vault: Vault) {
    this.file = file;
    this.vault = vault;
    this.sealed = readSealed(file.read());
  }

  has(project: string, name: string): boolean {
    return Object.hasOwn(this.sealed[project] ?? {}, name);
  }

  async set(project: string, name: string, value: string): Promise<void> {
    const sealed = await this.vault.seal(value);
    this.sealed = {
      ...this.sealed,
      [project]: { ...this.sealed[project], [name]: sealed },
    };
    this.save();
  }

  drop(project: string, name?: string): void {
    const mine = this.sealed[project];
    if (!mine) return;
    const next = { ...this.sealed };
    if (name === undefined) delete next[project];
    else {
      const rest = { ...mine };
      delete rest[name];
      next[project] = rest;
    }
    this.sealed = next;
    this.save();
  }

  /** 起 agent 进程时：解开清单里的每一条；没填的、解不开的记进 missing，不放进环境 */
  async open(
    project: string,
    vars: readonly ProjectVar[],
  ): Promise<{ env: Record<string, string>; missing: string[] }> {
    const env: Record<string, string> = {};
    const missing: string[] = [];
    for (const v of vars) {
      const s = this.sealed[project]?.[v.name];
      const got =
        s === undefined
          ? undefined
          : await this.vault.open(s).catch(() => undefined);
      if (got === undefined) missing.push(v.name);
      else env[v.name] = got;
    }
    return { env, missing };
  }

  flush(): void {
    this.file.flush();
  }

  private save(): void {
    this.file.write({ sealed: this.sealed });
  }
}

/** 存盘读回来逐项检查：坏的丢掉 */
function readSealed(raw: unknown): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  const all = (raw as { sealed?: unknown } | null)?.sealed;
  if (!all || typeof all !== "object") return out;
  for (const [project, names] of Object.entries(all)) {
    if (!names || typeof names !== "object") continue;
    const mine: Record<string, string> = {};
    for (const [name, sealed] of Object.entries(names))
      if (typeof sealed === "string") mine[name] = sealed;
    out[project] = mine;
  }
  return out;
}

/**
 * 告诉 AI 这个项目里有哪些变量、干什么用（adr-031 §2），只有名字和用途，一个值都不写。
 * 没有变量回空串
 */
export function varsPrompt(vars: readonly ProjectVar[]): string {
  const usable = vars.filter((v) => v.set);
  if (usable.length === 0) return "";
  const lines = usable.map(
    (v) => `- \`${v.name}\`${v.purpose ? ` — ${v.purpose}` : ""}`,
  );
  return [
    "## Project environment variables",
    "",
    "These variables are already set in the environment of every command you run in this project. Refer to them by name (for example `$NAME`) in commands and config. Never print, echo, log, or write their values into files, commit messages, or your replies; if a command would show a value, mask it.",
    "",
    ...lines,
  ].join("\n");
}
