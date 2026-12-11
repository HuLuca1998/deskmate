import { PLUGIN_ID } from "../contract/plugins/manifest.ts";
import type { PluginService } from "../modules/plugins/service.ts";
import { SDK_PATH, servePluginFile, serveSdk } from "./files.ts";

/**
 * 插件页面的文件（插件 2.0，adr-030 补记）：`/plugins/<id>/<路径>` 和 `/__deskmate/sdk.js`。
 * 不要令牌：插件代码来自公开的仓库，不是秘密；页面能做的事都经父页面转。
 * 不是这两个前缀回 undefined，交给后面的鉴权和路由。
 */
export function pluginStatic(plugins: () => PluginService) {
  return async (pathname: string): Promise<Response | undefined> => {
    if (pathname === SDK_PATH) return serveSdk();
    if (!pathname.startsWith("/plugins/")) return undefined;
    const rest = pathname.slice("/plugins/".length);
    const slash = rest.indexOf("/");
    const id = slash < 0 ? rest : rest.slice(0, slash);
    const active = PLUGIN_ID.test(id) ? plugins().active(id) : undefined;
    if (!active || slash < 0)
      return new Response("not found", {
        status: 404,
        headers: { "access-control-allow-origin": "*" },
      });
    return servePluginFile(
      new URL(`http://plugin/${rest.slice(slash + 1)}`),
      active.manifest,
      active.dir,
      active.commit,
    );
  };
}
