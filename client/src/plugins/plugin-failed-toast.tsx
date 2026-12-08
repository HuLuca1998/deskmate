import { ChevronRight, TriangleAlert, X } from "lucide-react";
import { toast } from "sonner";
import type { PluginInfo } from "../../../server/src/contract/plugins/info.ts";
import { i18n } from "../i18n/index.ts";
import { classifyPluginError, type PluginFailedPayload, pluginFailedTarget } from "./plugin-error.ts";
import { pluginTextKey } from "./plugin-text.ts";

/**
 * 收到 plugins.failed（宿主连崩后放弃自动重启）时弹出的可点击提示（product.md 第 101 条）：
 * 用现有的 sonner Toaster 承载，整条可点击打开对应插件面板（没有菜单项则跳去该插件设置页），
 * 右侧保留纯图标关闭按钮（硬规矩 7）。颜色全取主题变量（07-color）。
 */
export function showPluginFailedToast(
  payload: PluginFailedPayload,
  plugins: readonly PluginInfo[],
  onOpen: (target: ReturnType<typeof pluginFailedTarget>) => void,
): void {
  const t = (key: string, params?: Record<string, unknown>) => String(i18n.t(key, params ?? {}));
  const nameKey = pluginTextKey.name(payload.id);
  const name = i18n.exists(nameKey) ? t(nameKey) : payload.id;
  const kind = classifyPluginError(payload.error);
  const title = t("plugins:error.toastTitle", { name });
  const description = t("plugins:error.toastDesc", { reason: t(`plugins:error.reason.${kind}`) });
  const closeLabel = t("common:close");
  const target = pluginFailedTarget(plugins, payload.id);

  toast.custom(
    (toastId) => (
      <div
        role="alert"
        data-plugin-failed-toast={payload.id}
        className="flex w-[348px] max-w-[calc(100vw-2rem)] items-center gap-1 rounded-xl bg-popover p-1.5 text-popover-foreground shadow-dialog ring-1 ring-border"
      >
        <button
          type="button"
          onClick={() => {
            onOpen(target);
            toast.dismiss(toastId);
          }}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-[background-color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.985]"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-destructive/12 text-destructive shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--destructive)_24%,transparent)]">
            <TriangleAlert className="size-4" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <b className="truncate text-[13px] leading-snug font-semibold text-popover-foreground">{title}</b>
            <span className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">{description}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </button>
        <button
          type="button"
          title={closeLabel}
          aria-label={closeLabel}
          onClick={() => toast.dismiss(toastId)}
          className="grid size-7 shrink-0 place-items-center self-start rounded-lg text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
    ),
    {
      id: `plugin-failed-${payload.id}`,
      duration: 10_000,
    },
  );
}
