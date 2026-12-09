import assert from "node:assert/strict";
import { readManifest } from "../contract/plugins/manifest.ts";
import { EventHub } from "../http/events-hub.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { PluginState } from "../modules/plugins/state.ts";
import type { safeRequest } from "./safe-http.ts";

/** plugin-api 的几份测试共用的夹具：一个叫 lyrics 的样例插件、它的依赖、发请求的小工具 */

const parsed = readManifest({
  id: "lyrics",
  name: "Lyrics",
  description: "d",
  version: "0.1.0",
  engines: { deskmate: "^1.0" },
  main: "dist/main.js",
  ui: "dist/ui",
  permissions: {
    hosts: ["https://lrclib.net", "https://*.126.net", "wss://ws.lrclib.net"],
  },
  contributes: {
    widgets: [
      { id: "two", title: "Two lines", description: "d", sizes: [[4, 2]] },
      {
        id: "page",
        title: "Page",
        description: "d",
        sizes: [[2, 2]],
        page: "w.html",
      },
    ],
  },
});
assert.ok(parsed.ok);
export const manifest = parsed.manifest;

export function deps(requestImpl?: typeof safeRequest) {
  const state = new PluginState({}, new EventHub());
  const failed: string[] = [];
  const service = {
    active: (id: string) =>
      id === "lyrics" ? { manifest, dir: "/tmp" } : undefined,
    setWidgetView: (id: string, widget: string, view: unknown) => {
      const entry = manifest.widgets.find((w) => w.id === widget);
      if (!entry || entry.page) throw new Error("not a data widget");
      state.setView(id, widget, view);
    },
    reportError: (id: string, reason: string) =>
      failed.push(`${id}: ${reason}`),
  } as unknown as PluginService;
  return {
    service,
    state,
    failed,
    ...(requestImpl ? { request: requestImpl } : {}),
  };
}

export const post = (
  action: string,
  body: unknown,
  type = "application/json",
) =>
  new Request(`deskmate-plugin://lyrics/__api/v1/${action}`, {
    method: "POST",
    headers: { "content-type": type },
    body: JSON.stringify(body),
  });

export async function codeOf(res: Response): Promise<number> {
  return ((await res.json()) as { code: number }).code;
}
