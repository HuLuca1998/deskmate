import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type AgentCatalog,
  type AgentEffort,
  effortOf,
  modelOptionOf,
  thoughtOptionOf,
} from "../contract/chat/agents.ts";
import type { ConfigOption } from "../contract/chat/views.ts";
import { AgentLink } from "./acp/link.ts";
import type { Command, Launch } from "./acp/process.ts";
import { loadAcp } from "./acp/sdk.ts";

/**
 * 模型表（adr-019 §1、§2）：起一次 agent 问出全部配置项和每个模型的思考等级；
 * 平时对话里 agent 回的配置项并进来；新对话的默认值按它检查、排好先后。
 * 只讲标准 ACP，不认识哪一家。
 */

/** 拉模型表用的空目录：agent 会在这里开会话，别开在主人的项目里 */
export const catalogDir = (): string => {
  const dir = path.join(os.tmpdir(), "deskmate-catalog");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};

const TIMEOUT_MS = 60_000;

/** 起 agent、开临时会话、把每个模型切一遍，记下思考等级；用完关掉进程 */
export async function probeCatalog(opts: {
  launch: Launch;
  spec: Command;
  cwd: string;
  version: string;
  now?: () => number;
  timeoutMs?: number;
}): Promise<AgentCatalog> {
  await loadAcp();
  const transport = opts.launch(opts.spec, opts.cwd);
  let exitDetail = "";
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("timed out")),
      opts.timeoutMs ?? TIMEOUT_MS,
    );
  });
  let link: AgentLink | undefined;
  const work = async (): Promise<AgentCatalog> => {
    link = await AgentLink.open(
      transport,
      {
        update: () => {},
        // 临时会话里不跑任何一轮，真问过来就一律不给
        permission: async () => ({ outcome: { outcome: "cancelled" } }),
        elicit: async () => ({ action: "decline" }),
        exit: (detail) => {
          exitDetail = detail;
        },
      },
      opts.version,
    );
    const got = await link.newSession(opts.cwd, []);
    const model = modelOptionOf(got.config);
    const efforts: AgentEffort[] = [];
    if (model) {
      for (const choice of model.choices) {
        const next = await link.setConfig(
          got.sessionId,
          model.id,
          choice.value,
        );
        efforts.push({
          model: choice.value,
          option: (next && thoughtOptionOf(next)) ?? null,
        });
      }
    }
    const out: AgentCatalog = {
      fetchedAt: (opts.now ?? Date.now)(),
      options: got.config,
      efforts,
    };
    if (link.hello.version) out.version = link.hello.version;
    // 临时会话用完就删（codex 支持）；agy 只能关，它会留一条 0 步的空对话（adr-019 补记）
    await link.discard(got.sessionId).catch(() => "kept");
    return out;
  };
  try {
    return await Promise.race([work(), timeout]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(exitDetail ? `${msg}\n${exitDetail}` : msg);
  } finally {
    clearTimeout(timer);
    if (link) link.close();
    else transport.kill();
  }
}

/**
 * 对话里 agent 回了一份配置项：并进已有的缓存（没缓存不建，等设置页去拉全的）。
 * 选项列表照新的，但 value 留缓存里的（那是 agent 自己的默认，对话里的是主人选的）；
 * 这次没出现的项留着（比如没有思考等级的模型下，思考等级那项不出现）；当前模型的思考等级记上。
 */
export function mergeObserved(
  cat: AgentCatalog,
  config: readonly ConfigOption[],
): AgentCatalog {
  const options = cat.options.map((old) => {
    const seen = config.find((o) => o.id === old.id);
    return seen ? { ...seen, value: old.value } : old;
  });
  for (const o of config)
    if (!options.some((x) => x.id === o.id)) options.push(o);
  const model = modelOptionOf(config);
  let efforts = cat.efforts;
  if (model) {
    const option = thoughtOptionOf(config) ?? null;
    efforts = [
      ...cat.efforts.filter((e) => e.model !== model.value),
      { model: model.value, option },
    ];
  }
  return { ...cat, options, efforts };
}

const offers = (o: ConfigOption | null | undefined, value: string) =>
  o?.choices.some((c) => c.value === value) === true;

/**
 * 没连着进程的对话该给界面看的配置项：对话里存的是它的进程上次报的那份，agent 升级、出了新模型之后就旧了，
 * 主人在发话之前选不到新的。所以选项照模型表里最新的，值留对话自己的；思考等级的档跟着对话当前的模型。
 * 值不在新选项里了（那个模型下线了）就用模型表的值，也就是进程起来后 agent 自己会落到的那个。
 * 模型表里没有的项、没有模型表，都原样留着。
 */
export function freshConfig(
  cat: AgentCatalog | undefined,
  stored: readonly ConfigOption[],
): ConfigOption[] {
  if (!cat) return [...stored];
  const fresh = (old: ConfigOption): ConfigOption => {
    const now = cat.options.find((o) => o.id === old.id);
    return now
      ? { ...now, value: offers(now, old.value) ? old.value : now.value }
      : old;
  };
  const storedModel = modelOptionOf(stored);
  const model = storedModel && fresh(storedModel);
  return stored.map((old) => {
    if (old.id === model?.id) return model;
    if (old.category !== "thought_level" || !model) return fresh(old);
    const levels = effortOf(cat, model.value);
    // 不知道这个模型有哪几档，或它没有思考等级：留着对话里的，进程起来后以 agent 报的为准
    if (!levels) return old;
    return {
      ...levels,
      value: offers(levels, old.value) ? old.value : levels.value,
    };
  });
}

/** 思考等级那一项的 id：agent 自己的当前模型可能没有思考等级，那就从别的模型的记录里找 */
export function thoughtIdOf(cat: AgentCatalog): string | undefined {
  return (
    thoughtOptionOf(cat.options)?.id ??
    cat.efforts.find((e) => e.option)?.option?.id
  );
}

/**
 * 默认值按缓存检查，留下还对得上的：模型得在模型表里；思考等级按默认模型（没设就按 agent 自己的当前模型）能选的档；
 * 别的项得在那一项的选项里。没有缓存就原样留着（新对话时 agent 自己会跳过不认识的）。
 */
export function validDefaults(
  cat: AgentCatalog | undefined,
  defaults: Readonly<Record<string, string>>,
): Record<string, string> {
  if (!cat) return { ...defaults };
  const model = modelOptionOf(cat.options);
  const thoughtId = thoughtIdOf(cat);
  const out: Record<string, string> = {};
  for (const [id, value] of Object.entries(defaults)) {
    if (model && id === model.id) {
      if (offers(model, value)) out[id] = value;
      continue;
    }
    if (id === thoughtId) continue;
    const opt = cat.options.find((o) => o.id === id);
    if (offers(opt, value)) out[id] = value;
  }
  const level = thoughtId === undefined ? undefined : defaults[thoughtId];
  if (thoughtId !== undefined && level !== undefined) {
    const m = (model && out[model.id]) ?? model?.value;
    const levels =
      m === undefined ? thoughtOptionOf(cat.options) : effortOf(cat, m);
    // 不知道这个模型有哪几档（缓存里没有）：先留着，新对话时 agent 自己会跳过不认的
    if (levels === undefined || offers(levels, level)) out[thoughtId] = level;
  }
  return out;
}

/** 新对话的 chosen（adr-019 §2）：模型排第一、思考等级第二（思考等级的档跟着模型变），别的照原样 */
export function chosenFrom(
  cat: AgentCatalog | undefined,
  defaults: Readonly<Record<string, string>>,
): Record<string, string> {
  const valid = validDefaults(cat, defaults);
  const modelId = cat ? (modelOptionOf(cat.options)?.id ?? "model") : "model";
  const thoughtId = cat ? thoughtIdOf(cat) : undefined;
  const order = [modelId, thoughtId].filter((x): x is string => !!x);
  const out: Record<string, string> = {};
  for (const id of order) if (valid[id] !== undefined) out[id] = valid[id];
  for (const [id, value] of Object.entries(valid))
    if (!(id in out)) out[id] = value;
  return out;
}
