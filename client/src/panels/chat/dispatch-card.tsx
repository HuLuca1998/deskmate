import {
  ArrowUpRight,
  CornerDownLeft,
  Eye,
  Hourglass,
  IdCard,
  ListTree,
  type LucideIcon,
  MessageSquare,
  PauseCircle,
  Send,
  Square,
  Star,
  Target,
  UserPlus,
  Users,
} from "lucide-react";
import type { Dispatch } from "../../../../server/src/contract/chat/tool-views.ts";
import { useOpenPanel } from "../../components/shell/shell-context.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId } from "./chat-panels.ts";

/**
 * 派遣活卡片（adr-026 2026-12-15 补记，product.md 第 145 条）：
 * 内核派遣工具（agents__*、goal__*）的调用不画成裸 JSON，而是一张看得懂的卡片——
 * 动作措辞、角色、任务/结果摘要、评分，右上角「打开子对话」直接进那个子会话。
 */

const ICON: Record<Dispatch["action"], LucideIcon> = {
  start: Send,
  report: ListTree,
  rate: Star,
  stop: Square,
  pause: PauseCircle,
  message: MessageSquare,
  answer: CornerDownLeft,
  peek: Eye,
  list: Users,
  roles: IdCard,
  role_new: UserPlus,
  wait: Hourglass,
  goal: Target,
};

export function DispatchCard({ dispatch }: { dispatch: Dispatch }) {
  const { t } = useT();
  const openPanel = useOpenPanel();
  const { action, session, role, text, score } = dispatch;
  const Icon = ICON[action];
  const openChat = session ? () => openPanel(chatPanelId(session)) : undefined;

  return (
    <div
      data-dispatch-card={action}
      className="flex flex-col gap-1 rounded-lg bg-card px-2.5 py-2 ring-1 ring-inset ring-border"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <Icon className="size-3.5 shrink-0 text-primary-text" aria-hidden />
        <span className="text-xs font-medium text-foreground">{t(`dispatch:card.action.${action}`)}</span>
        {role ? (
          <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-2xs font-medium text-foreground">
            {role}
          </span>
        ) : null}
        {score !== undefined ? (
          <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground tabular-nums">
            <Star className="size-3 shrink-0 text-warn" aria-hidden />
            {t("dispatch:card.scoreLabel", { score })}
          </span>
        ) : null}
        {openChat ? (
          <Tip label={t("dispatch:card.openChat")}>
            <button
              type="button"
              data-dispatch-open=""
              onClick={openChat}
              aria-label={t("dispatch:card.openChat")}
              className="dm-press-row dm-touch-target ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-caption text-primary-text outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>{t("dispatch:card.openChat")}</span>
              <ArrowUpRight className="size-3.5 shrink-0" aria-hidden />
            </button>
          </Tip>
        ) : null}
      </div>
      {text ? (
        <p className="m-0 line-clamp-2 text-caption leading-relaxed text-muted-foreground select-text">{text}</p>
      ) : null}
    </div>
  );
}
