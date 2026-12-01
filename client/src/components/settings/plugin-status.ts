import type { PluginInfo } from "../../../../server/src/contract/plugins/info.ts";
import type { Translate } from "../../i18n/use-t.ts";

/**
 * 插件状态的说法。出错的带上原因：server 给的原因有两种——词条的键（err.plugin.*，翻成句子）
 * 和沙箱里报上来的英文短句（原样放，不翻）。
 */
export function statusText(p: Pick<PluginInfo, "status" | "error">, t: Translate): string {
  if (p.status !== "error") return t(`plugins:status.${p.status}`);
  if (!p.error) return t("plugins:status.error");
  const reason = p.error.startsWith("err.") ? t(`messages:${p.error}`, { fields: "" }) : p.error;
  return t("plugins:status.errorWith", { reason });
}
