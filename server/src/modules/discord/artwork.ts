/**
 * 查公开的 https:// 专辑封面地址（docs/adr-012-Discord正在收听.md）：
 * Discord Rich Presence 只接受外部 https 图片 URL，不接受 base64 data URL。
 * 通过公开免密钥的 iTunes Search API 按歌名+歌手查一次并按 trackKey 缓存。
 */

const CACHE_LIMIT = 100;
const TIMEOUT_MS = 5_000;

export class ArtworkLookup {
  private readonly cache = new Map<string, string | null>();
  private readonly inflight = new Map<string, Promise<string | undefined>>();

  peek(trackKey: string): string | undefined {
    const got = this.cache.get(trackKey);
    return typeof got === "string" ? got : undefined;
  }

  async resolve(
    trackKey: string,
    title: string,
    artist: string,
  ): Promise<string | undefined> {
    if (this.cache.has(trackKey)) return this.peek(trackKey);
    const existing = this.inflight.get(trackKey);
    if (existing) return existing;
    const task = this.fetchUrl(title, artist)
      .then((url) => {
        this.remember(trackKey, url ?? null);
        return url;
      })
      .finally(() => {
        this.inflight.delete(trackKey);
      });
    this.inflight.set(trackKey, task);
    return task;
  }

  private remember(key: string, value: string | null): void {
    if (this.cache.size >= CACHE_LIMIT) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, value);
  }

  private async fetchUrl(
    title: string,
    artist: string,
  ): Promise<string | undefined> {
    const term = [title, artist].filter(Boolean).join(" ").trim();
    if (!term) return undefined;
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&entity=song&limit=3`;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return undefined;
      const body = (await res.json()) as {
        results?: Array<{ artworkUrl100?: unknown }>;
      };
      const raw = body.results?.find(
        (r) => typeof r.artworkUrl100 === "string",
      )?.artworkUrl100;
      if (typeof raw !== "string" || !raw.startsWith("https://"))
        return undefined;
      return raw.replace("100x100bb", "600x600bb");
    } catch {
      return undefined;
    }
  }
}
