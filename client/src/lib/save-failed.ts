import { toast } from "sonner";
import { i18n } from "../i18n/index.ts";
import { shouldNotifySaveFailed } from "./save-failed-gap.ts";

let last: number | undefined;

/**
 * 乐观更新没存上（连不上、被拒）时说一声：界面已经按新值画过了，不说的话主人以为改好了。
 * 调用方自己把值改回去；这里只管提示，并且限速（拖滑杆一秒改很多次，不能每次失败都弹）。
 */
export function notifySaveFailed(): void {
  const now = Date.now();
  if (!shouldNotifySaveFailed(now, last)) return;
  last = now;
  toast.error(i18n.t("common:saveFailed"), { id: "deskmate-save-failed" });
}
