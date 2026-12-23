import { ApiError, ERRORS } from "../../contract/api/errors.ts";
import { PLUGIN_ID } from "../../contract/plugins/manifest.ts";
import { readRef, readSource } from "../../contract/plugins/source.ts";
import type { Handler } from "../../http/router.ts";
import type { NodePluginHosts } from "../../plugins/node-host.ts";
import type { DesktopCards } from "./desktop.ts";
import type { PluginService } from "./service.ts";
import type { PluginState } from "./state.ts";

function field(body: unknown, name: string): unknown {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)[name]
    : undefined;
}

function text(raw: unknown, name: string): string {
  if (typeof raw !== "string" || !raw || raw.length > 64)
    throw new ApiError(ERRORS.invalid, { field: name });
  return raw;
}

function idOf(raw: unknown): string {
  if (typeof raw !== "string" || !PLUGIN_ID.test(raw))
    throw new ApiError(ERRORS.invalid, { field: "id" });
  return raw;
}

/** 主人这一侧（客户端、命令行）管插件的接口；插件自己调的经 plugins/bridge.ts 的转接表 */
function cardOf(raw: unknown): string {
  if (typeof raw !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(raw)) {
    throw new ApiError(ERRORS.invalid, { field: "card" });
  }
  return raw;
}

export const pluginsApi = (
  service: PluginService,
  state: PluginState,
  desktop: DesktopCards,
  host: Pick<NodePluginHosts, "page" | "presenceFrom">,
) => ({
  pluginsRelay: (({ body }) =>
    host.page(
      idOf(field(body, "id")),
      text(field(body, "method"), "method"),
      field(body, "params") ?? null,
      text(field(body, "frame"), "frame"),
    )) satisfies Handler,
  pluginsPresence: (({ body }) => {
    const visible = field(body, "visible");
    if (typeof visible !== "boolean" && visible !== null)
      throw new ApiError(ERRORS.invalid, { field: "visible" });
    // 固定样式组件的格子也报（插件接口 3.0）：带上是哪个组件
    const widget = field(body, "widget");
    if (
      widget !== undefined &&
      (typeof widget !== "string" || !/^[a-z][a-z0-9-]{0,31}$/.test(widget))
    )
      throw new ApiError(ERRORS.invalid, { field: "widget" });
    host.presenceFrom(
      idOf(field(body, "id")),
      text(field(body, "frame"), "frame"),
      visible,
      widget,
    );
    return null;
  }) satisfies Handler,
  pluginsRestart: (({ body }) =>
    service.restart(idOf(field(body, "id")))) satisfies Handler,
  pluginsList: (() => service.list()) satisfies Handler,
  pluginsListUpdates: (() => service.checkUpdates()) satisfies Handler,
  pluginsInspect: (async ({ body }) => {
    const source = readSource(field(body, "source"));
    if (!source) throw new ApiError(ERRORS.pluginBadSource);
    const rawRef = field(body, "ref");
    const ref =
      rawRef === undefined || rawRef === "" ? undefined : readRef(rawRef);
    if (rawRef !== undefined && rawRef !== "" && !ref)
      throw new ApiError(ERRORS.invalid, { field: "ref" });
    return service.inspect(source, ref);
  }) satisfies Handler,
  pluginsInstall: (({ body }) => {
    const token = field(body, "token");
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{8,64}$/.test(token)) {
      throw new ApiError(ERRORS.invalid, { field: "token" });
    }
    return service.install(token);
  }) satisfies Handler,
  pluginsUpgrade: (({ body }) =>
    service.upgrade(idOf(field(body, "id")))) satisfies Handler,
  pluginsUpdate: (({ body }) => {
    const enabled = field(body, "enabled");
    if (typeof enabled !== "boolean")
      throw new ApiError(ERRORS.invalid, { field: "enabled" });
    return service.setEnabled(idOf(field(body, "id")), enabled);
  }) satisfies Handler,
  pluginsDelete: (({ body }) => {
    const keep = field(body, "keepData");
    if (keep !== undefined && typeof keep !== "boolean")
      throw new ApiError(ERRORS.invalid, { field: "keepData" });
    return service.remove(idOf(field(body, "id")), keep === true);
  }) satisfies Handler,
  pluginsGetSettings: (({ query }) =>
    service.settingsOf(idOf(query.get("id")))) satisfies Handler,
  pluginsUpdateSettings: (({ body }) =>
    service.updateSettings(
      idOf(field(body, "id")),
      field(body, "values"),
    )) satisfies Handler,
  pluginsListWidgetViews: (() => state.listViews()) satisfies Handler,
  pluginsListDesktop: (() => desktop.list()) satisfies Handler,
  pluginsOpenDesktop: (({ body }) => {
    const id = idOf(field(body, "id"));
    return desktop.show(
      id,
      cardOf(field(body, "card")),
      service.active(id)?.manifest,
    );
  }) satisfies Handler,
  pluginsCloseDesktop: (({ body }) =>
    desktop.hide(
      idOf(field(body, "id")),
      cardOf(field(body, "card")),
    )) satisfies Handler,
  pluginsResizeDesktop: (({ body }) => {
    const id = idOf(field(body, "id"));
    const expanded = field(body, "expanded");
    if (typeof expanded !== "boolean")
      throw new ApiError(ERRORS.invalid, { field: "expanded" });
    return desktop.resize(
      id,
      cardOf(field(body, "card")),
      service.active(id)?.manifest,
      expanded,
    );
  }) satisfies Handler,
});
