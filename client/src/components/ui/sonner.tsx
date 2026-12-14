import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from "lucide-react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import { useT } from "../../i18n/use-t.ts";

/**
 * 全局提示（吐司）。2026-12-14 主人反馈「提示吐司遮挡且无法关闭」：原先在右下角，正好压在输入框的发送键、
 * 首页右下的编辑钮上；鼠标停在上面计时就暂停，又没有关闭键，只能干等。现在：
 * - 放顶上正中、让开窗口标签栏（42px）和面板顶栏（≤44px）：对话里只盖内容上沿；设置对话框开着时落在它标题栏
 *   中间的空白（右上角会压住对话框的关闭键，web-check 截图看到过）；标签栏本身是拖动区，放那儿真客户端里点不到
 * - 每条都带关闭键，图标钮、无障碍名走多语言。sonner 的 loading 类型不给关闭键、也永不自己走，所以不用它：
 *   进行中的提示用普通提示加转圈图标（hooks/env-notices.ts 的 noticeStyle）
 */
const TOP = "calc(var(--safe-top) + 96px)";
const TOP_MOBILE = "calc(var(--safe-top) + 56px)";

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();
  const { t } = useT();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      position="top-center"
      offset={{ top: TOP }}
      mobileOffset={{ top: TOP_MOBILE, left: "max(16px, var(--safe-left))", right: "max(16px, var(--safe-right))" }}
      closeButton
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          // 默认 356px：中尺寸（820 宽）里设置对话框左栏到 235px，居中的提示左缘落到 232 会压住它
          "--width": "320px",
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        closeButtonAriaLabel: t("common:close"),
        classNames: {
          toast: "cn-toast !pr-10",
          // 默认的关闭键是左上角露出一半的小圆钮，不好点也不像这套界面：收进右侧，和别处的图标钮一个样子
          closeButton:
            "!left-auto !right-2 !top-1/2 !size-6 !-translate-y-1/2 !translate-x-0 !rounded-md !border-0 !bg-transparent !text-muted-foreground hover:!bg-accent hover:!text-foreground",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
