import { ChevronRight, Store, X } from "lucide-react";
import { toast } from "sonner";
import { i18n } from "../../i18n/index.ts";

/**
 * 没有开着的插件能打开目标（如对话里的文件）时弹出的整条可点提示（adr-022 §5）：
 * 照 plugin-failed-toast.tsx 的样式，整条点击直达「设置 → 插件市场」，右侧保留纯图标关闭按钮（硬规矩 7）。
 * 宿主不认识任何具体插件，文案里不出现插件名（硬规矩 2）。
 */
export function showOpenNoHandlerToast(onOpenMarket: () => void): void {
  const t = (key: string) => String(i18n.t(key));
  const title = t("shell:open.noHandler");
  const description = t("shell:open.findPlugin");
  const closeLabel = t("common:close");

  toast.custom(
    (toastId) => (
      <div
        role="status"
        data-open-no-handler-toast
        className="flex w-[348px] max-w-[calc(100vw-2rem)] items-center gap-1 rounded-xl bg-popover p-1.5 text-popover-foreground shadow-dialog ring-1 ring-border"
      >
        <button
          type="button"
          onClick={() => {
            onOpenMarket();
            toast.dismiss(toastId);
          }}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-[background-color,transform,translate,scale] duration-(--dur-1) outline-none hover:bg-accent/70 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.985]"
        >
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/12 text-primary shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--primary)_24%,transparent)]">
            <Store className="size-4" aria-hidden />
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
          className="grid size-7 shrink-0 cursor-pointer place-items-center self-start rounded-lg text-muted-foreground transition-colors duration-(--dur-1) outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
    ),
    {
      id: "open-no-handler",
      duration: 8_000,
    },
  );
}
