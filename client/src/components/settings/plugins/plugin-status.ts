import type { PluginInfo } from "../../../../../server/src/contract/plugins/info.ts";
import type { Translate } from "../../../i18n/use-t.ts";
import { dropHangingColon } from "../../../lib/hanging-colon.ts";

/** 插件状态小圆点的主题色类：列表、侧栏子菜单和详情卡共用一份 */
export const STATUS_DOT: Record<PluginInfo["status"], string> = {
  running: "bg-ok",
  idle: "bg-ok",
  disabled: "bg-muted-foreground/50",
  error: "bg-destructive",
  incompatible: "bg-warn",
};

/**
 * 插件状态的说法。出错的带上原因：server 给的原因有两种——词条的键（err.plugin.*，翻成句子）
 * 和沙箱里报上来的英文短句（原样放，不翻）。
 */
export function statusText(p: Pick<PluginInfo, "status" | "error">, t: Translate): string {
  if (p.status !== "error") return t(`plugins:status.${p.status}`);
  if (!p.error) return t("plugins:status.error");
  // 清单坏了的那句是「……：{{fields}}」，哪几项坏了服务端没带：不剩一个悬着的冒号
  const reason = p.error.startsWith("err.") ? dropHangingColon(t(`messages:${p.error}`, { fields: "" })) : p.error;
  return t("plugins:status.errorWith", { reason });
}
