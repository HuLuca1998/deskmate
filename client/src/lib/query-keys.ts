/**
 * 缓存的键：唯一出处（docs/rules/15-api.md §8）。作废一律按前缀。
 * 推送事件到了按这张表写缓存（hooks/use-events.ts）。
 */
export const qk = {
  appInfo: ["app", "info"] as const,
  settings: ["settings"] as const,
  dock: ["dock"] as const,
  update: ["update", "state"] as const,
  pins: ["pins"] as const,
  island: ["island", "layout"] as const,
  editing: ["ui", "editing"] as const,
  permissions: ["permissions"] as const,
  placements: (place: string) => ["placements", place] as const,
};
