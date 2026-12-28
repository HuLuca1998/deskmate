import { AlertCircle, Archive, Columns2, MoreHorizontal, Pencil, Plug, Trash2 } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { useT } from "../../i18n/use-t.ts";
import { chatPanelId, relativeTime } from "../../panels/chat/chat-panels.ts";
import { AgentIconById } from "../agent-icon.tsx";
import { Tip } from "../tooltip.tsx";
import { badgeOf, worksForLead } from "./project-menu.ts";
import { endSidebarDrag, startSidebarDrag } from "./sidebar-drag.ts";

/** 项目菜单里的小件：对话行、图标按钮加下拉菜单（project-menu.tsx 用） */

export const ICON_BTN =
  "dm-press-icon grid size-6 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-secondary hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring disabled:opacity-40";

export const BADGES = {
  waiting: <i aria-hidden className="size-[7px] shrink-0 rounded-full bg-primary ring-2 ring-primary/25" />,
  // 跑着的对话：一颗慢慢呼吸的小点，比转圈安静，一列里好几个在跑也不晃眼
  running: <i aria-hidden className="size-[6px] shrink-0 animate-breathe rounded-full bg-foreground/70" />,
  error: <AlertCircle aria-hidden className="size-3 shrink-0 text-destructive" />,
};

/** 刚跑完的那一下：从「在跑」变成没有标记时，亮一颗强调色的点、几秒后淡掉——眼睛扫到侧栏就知道哪个刚做完 */
const DONE_MS = 2600;
function useJustFinished(badge: keyof typeof BADGES | undefined): boolean {
  const prev = useRef(badge);
  const [done, setDone] = useState(false);
  useEffect(() => {
    const was = prev.current;
    prev.current = badge;
    if (was !== "running" || badge !== undefined) {
      setDone(false);
      return;
    }
    setDone(true);
    const timer = setTimeout(() => setDone(false), DONE_MS);
    return () => clearTimeout(timer);
  }, [badge]);
  return done;
}

/** 子代理对话每深一层往里缩一格（整行缩，选中的底色跟着缩）；Tailwind 要见到完整类名，所以列出来 */
const INDENT = ["", "ml-4", "ml-8", "ml-12"] as const;

/** 一个对话：agent 图标、状态标记、标题、相对时间；悬停或右键露出操作菜单 */
export function SessionRow(p: {
  session: SessionMeta;
  /** 子代理对话的层数：0 是主对话，往里每层缩进一格 */
  depth?: number;
  now: number;
  open: boolean;
  active: boolean;
  /** 是不是这个项目里唯一的 Tab 停靠点；别的行 tabIndex -1，用上下键过去 */
  tabStop?: boolean;
  draggable?: boolean;
  onOpen(): void;
  onSplitRight?(): void;
  onRename(): void;
  onArchive(): void;
  onDelete(): void;
}) {
  const { t } = useT();
  const [menu, setMenu] = useState(false);
  const title = p.session.title.trim() || t("chat:untitled");
  const rel = relativeTime(p.session.updatedAt, p.now);
  const badge = badgeOf(p.session.status, worksForLead(p.session));
  const done = useJustFinished(badge);
  const depth = p.depth ?? 0;
  return (
    <div
      data-chat-depth={depth}
      className={cn(
        "group/session relative flex h-[30px] items-center rounded-lg transition-[background-color,color] duration-(--dur-1)",
        INDENT[Math.min(depth, INDENT.length - 1)],
        p.active ? "bg-sidebar-accent text-sidebar-foreground" : "hover:bg-sidebar-accent/65",
      )}
    >
      <Tip label={p.session.manager ? t("chat:fromManager", { title }) : title} side="right" disabled={menu}>
        <button
          type="button"
          draggable={p.draggable}
          data-chat-session={p.session.id}
          data-sidebar-panel={chatPanelId(p.session.id)}
          aria-current={p.active ? "page" : undefined}
          tabIndex={p.tabStop === false ? -1 : 0}
          onClick={p.onOpen}
          onKeyDown={(e) => {
            // ⇧F10 / 菜单键开「⋯」菜单（它本身不占 Tab 停靠点）；上下键、Home、End 在对话行之间走
            if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
              e.preventDefault();
              setMenu(true);
              return;
            }
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
            const scope = e.currentTarget.closest("section") ?? document;
            const rows = [...scope.querySelectorAll<HTMLElement>("[data-chat-session]")].filter(
              (n) => n.offsetParent !== null,
            );
            const at = rows.indexOf(e.currentTarget);
            const next =
              e.key === "Home" ? rows[0] : e.key === "End" ? rows.at(-1) : rows[at + (e.key === "ArrowDown" ? 1 : -1)];
            if (next) {
              e.preventDefault();
              next.focus();
            }
          }}
          onDragStart={p.draggable ? (e) => startSidebarDrag(e, chatPanelId(p.session.id)) : undefined}
          onDragEnd={p.draggable ? endSidebarDrag : undefined}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(true);
          }}
          className={cn(
            "dm-press-row flex h-full min-w-0 flex-1 items-center gap-1.5 rounded-lg pr-2 pl-2.5 text-left text-body outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sidebar-ring",
            p.active
              ? "font-medium text-sidebar-foreground"
              : p.open
                ? "text-sidebar-foreground/90"
                : "text-muted-foreground group-hover/session:text-sidebar-foreground",
          )}
        >
          <AgentIconById id={p.session.agent} className="size-3.5" />
          {badge ? (
            <>
              {BADGES[badge]}
              <span className="sr-only">{t(`chat:status.${badge}`)}</span>
            </>
          ) : done ? (
            <i aria-hidden data-just-finished="" className="dm-done-dot size-[6px] shrink-0 rounded-full bg-primary" />
          ) : null}
          {/* 外部管理者派的活单（adr-036）：一个小插头，和主人自己开的对话分开 */}
          {p.session.manager ? (
            <Plug aria-label={t("chat:managerJob")} className="size-3 shrink-0 text-muted-foreground" />
          ) : null}
          <span className="min-w-0 flex-1 truncate">{title}</span>
          {/* 相对时间排在标题后面、自己占位（不压缩）：以前是绝对定位叠在右边，只给它留了固定的一小段，
              「10分钟」「13分钟」比那一段宽就和标题叠字。悬停或打开菜单时淡出，让位给操作钮（位置不变，不抖） */}
          <span
            aria-hidden
            className={cn(
              "min-w-6 shrink-0 pl-1.5 text-right text-caption font-normal text-muted-foreground tabular-nums transition-opacity duration-(--dur-1)",
              menu ? "opacity-0" : "group-focus-within/session:opacity-0 group-hover/session:opacity-0",
            )}
          >
            {rel.key === "justNow" ? t("chat:time.justNow") : t(`chat:time.${rel.key}`, { count: rel.count })}
          </span>
        </button>
      </Tip>
      <Menu
        label={t("shell:projects.sessionMore")}
        icon={<MoreHorizontal className="size-3.5" />}
        open={menu}
        onOpenChange={setMenu}
        tabIndex={-1}
        width="w-44"
        className={cn(
          "absolute right-0.5",
          menu
            ? "opacity-100"
            : "opacity-0 group-focus-within/session:opacity-100 group-hover/session:opacity-100 focus-visible:opacity-100",
        )}
      >
        {p.onSplitRight ? (
          <>
            <DropdownMenuItem data-session-menu-action="split-right" onClick={p.onSplitRight}>
              <Columns2 />
              {t("shell:projects.splitRight")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem data-session-menu-action="rename" onClick={p.onRename}>
          <Pencil />
          {t("shell:projects.renameSession")}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={p.onArchive}>
          <Archive />
          {t("shell:projects.archiveSession")}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={p.onDelete}>
          <Trash2 />
          {t("shell:projects.deleteSession")}
        </DropdownMenuItem>
      </Menu>
    </div>
  );
}

/** 图标按钮 + 往右弹的下拉菜单 */
export function Menu(p: {
  label: string;
  icon: ReactNode;
  children: ReactNode;
  open?: boolean;
  onOpenChange(open: boolean): void;
  disabled?: boolean;
  /** -1：不占 Tab 停靠点（对话行的「⋯」用 ⇧F10 打开） */
  tabIndex?: number;
  width?: string;
  className?: string;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const isOpen = p.open ?? localOpen;
  const handleOpenChange = (next: boolean) => {
    setLocalOpen(next);
    p.onOpenChange(next);
  };
  return (
    <DropdownMenu open={p.open} onOpenChange={handleOpenChange}>
      <Tip label={p.label} disabled={isOpen}>
        <DropdownMenuTrigger
          aria-label={p.label}
          disabled={p.disabled}
          tabIndex={p.tabIndex}
          onClick={(e) => e.stopPropagation()}
          className={cn(ICON_BTN, p.className)}
        >
          {p.icon}
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent side="right" align="start" className={p.width ?? "w-48"}>
        {p.children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
