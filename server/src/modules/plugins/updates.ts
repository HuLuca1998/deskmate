import type { PluginUpdateCheck } from "../../contract/plugins/updates.ts";

export interface UpdateTarget {
  id: string;
  source: string;
  ref?: string;
  commit: string;
}

/** 一次最多同时问几个远端：插件不多，别一下子开一堆 git 进程 */
const PARALLEL = 4;

/**
 * 逐个问远端最新提交（product.md 第 103 条）。不下载代码、不动装着的插件；
 * 某一个没问到只在它那一项带上 error，不影响别的。
 */
export async function checkUpdates(
  targets: readonly UpdateTarget[],
  head: (source: string, ref: string | undefined) => Promise<string>,
): Promise<PluginUpdateCheck[]> {
  const out: PluginUpdateCheck[] = new Array(targets.length);
  let next = 0;
  const worker = async () => {
    while (next < targets.length) {
      const i = next++;
      const t = targets[i];
      if (!t) continue;
      try {
        const latest = await head(t.source, t.ref);
        out[i] = {
          id: t.id,
          commit: t.commit,
          latest,
          hasUpdate: latest !== t.commit,
        };
      } catch (err) {
        out[i] = {
          id: t.id,
          commit: t.commit,
          hasUpdate: false,
          error:
            err instanceof Error ? err.message.slice(0, 200) : "check failed",
        };
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, targets.length) }, worker),
  );
  return out;
}
