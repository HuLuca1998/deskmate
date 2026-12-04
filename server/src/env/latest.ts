import { execFile } from "node:child_process";

/**
 * 查新版本（adr-018 §4）：npm 包查 registry 的 latest，Homebrew 的几项一次 `brew info --json=v2`，
 * node 查 nodejs.org 的版本表。查不到的不报错，只是不标新版。
 */

export type Fetch = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<Response>;

const TIMEOUT = 8000;

async function json(fetcher: Fetch, url: string): Promise<unknown> {
  const res = await fetcher(url, { signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

export async function npmLatest(
  fetcher: Fetch,
  pkg: string,
): Promise<string | undefined> {
  try {
    const raw = await json(
      fetcher,
      `https://registry.npmjs.org/${pkg.replace("/", "%2F")}/latest`,
    );
    const v = (raw as { version?: unknown } | null)?.version;
    return typeof v === "string" ? v : undefined;
  } catch {
    return undefined;
  }
}

export interface NodeRelease {
  version: string;
}

/** nodejs.org 版本表里最新的 LTS（表按新到旧排） */
export function pickLts(raw: unknown): NodeRelease | undefined {
  if (!Array.isArray(raw)) return undefined;
  for (const r of raw) {
    if (typeof r !== "object" || r === null) continue;
    const { version, lts } = r as { version?: unknown; lts?: unknown };
    if (typeof version === "string" && /^v\d+\.\d+\.\d+$/.test(version) && lts)
      return { version };
  }
  return undefined;
}

export async function nodeLts(
  fetcher: Fetch,
): Promise<NodeRelease | undefined> {
  try {
    return pickLts(await json(fetcher, "https://nodejs.org/dist/index.json"));
  } catch {
    return undefined;
  }
}

/** `brew info --json=v2` 的结果拆成 名字 → 最新版 */
export function parseBrewInfo(raw: unknown): Map<string, string> {
  const out = new Map<string, string>();
  if (typeof raw !== "object" || raw === null) return out;
  const r = raw as { formulae?: unknown; casks?: unknown };
  for (const f of Array.isArray(r.formulae) ? r.formulae : []) {
    const name = (f as { name?: unknown }).name;
    const stable = (f as { versions?: { stable?: unknown } }).versions?.stable;
    if (typeof name === "string" && typeof stable === "string")
      out.set(name, stable);
  }
  for (const c of Array.isArray(r.casks) ? r.casks : []) {
    const token = (c as { token?: unknown }).token;
    const version = (c as { version?: unknown }).version;
    if (typeof token === "string" && typeof version === "string")
      out.set(token, version.split(",")[0] ?? version);
  }
  return out;
}

/** 一次查完 Homebrew 的几项（formula 和 cask 分两次，brew 不让混着问） */
export async function brewLatest(
  brew: string,
  env: Record<string, string>,
  formulae: string[],
  casks: string[],
): Promise<Map<string, string>> {
  const ask = (args: string[]) =>
    new Promise<Map<string, string>>((resolve) => {
      execFile(
        brew,
        ["info", "--json=v2", ...args],
        {
          env: { ...env, HOMEBREW_NO_AUTO_UPDATE: "1" },
          timeout: 20_000,
          maxBuffer: 16 * 1024 * 1024,
        },
        (err, stdout) => {
          try {
            resolve(err ? new Map() : parseBrewInfo(JSON.parse(stdout)));
          } catch {
            resolve(new Map());
          }
        },
      );
    });
  const [a, b] = await Promise.all([
    formulae.length
      ? ask(["--formula", ...formulae])
      : new Map<string, string>(),
    casks.length ? ask(["--cask", ...casks]) : new Map<string, string>(),
  ]);
  return new Map([...a, ...b]);
}
