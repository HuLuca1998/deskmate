import type { IDockviewPanelProps } from "dockview-react";
import { Archive, ArchiveRestore, ArrowDown, Info, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import type { Folded } from "../../../../server/src/contract/chat/fold.ts";
import type { SessionMeta } from "../../../../server/src/contract/chat/views.ts";
import { AgentIcon } from "../../components/agent-icon.tsx";
import { useOpenTarget } from "../../components/shell/shell-context.ts";
import { Tip } from "../../components/tooltip.tsx";
import { useAgents, useChat, useChatActions, useDuration, useProjects } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { useCompact } from "../../lib/platform.ts";
import { keepFollowing, pinnedPlan, sessionIdFromPanel, turnBusy } from "./chat-panels.ts";
import { Composer } from "./composer.tsx";
import { Environment } from "./environment.tsx";
import { ItemView } from "./items.tsx";
import { followTarget, type TurnFile, turnFiles, turnFilesKey } from "./open-file.ts";
import { type ChatFiles, ChatFilesProvider } from "./open-file-context.tsx";
import { PinnedPlan } from "./plan.tsx";
import { TurnFiles } from "./turn-files.tsx";
import { CompactWorkbench } from "./workbench/compact-workbench.tsx";
import { useWorkbench } from "./workbench/use-workbench.ts";
import { Workbench } from "./workbench/workbench.tsx";
import { WorkbenchBar } from "./workbench/workbench-bar.tsx";

/**
 * 对话面板（adr-017，product.md 第 90 条）：顶栏 → 对话 → 状态行 → 输入框；环境信息浮在右上角。
 * 有会话插件时顶栏下面是工作台（adr-023）：对话在中间，插件的视图停靠在左、右、下。
 * 不抖的几条：条目只往后加、原地变，新来的淡入（transform/opacity）；贴着底部时内容一长就同一帧跟到底
 * （ResizeObserver 在画之前回调）；「工作中」在输入框上面固定的一行里，不在对话里跳来跳去；
 * 长对话只画最后一段，往上翻到顶再多画一段，位置靠浏览器的滚动锚定保持。
 */

const PAGE = 80;
/** 跟随 agent 的合批时间（设计稿 A 第 5 条） */
const FOLLOW_MS = 400;
const EMPTY_TURN_FILES: readonly TurnFile[] = [];

function useFeed(folded: Folded | undefined) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement>(null);
  // 对话的正文可能晚一步才挂上（放在工作台里时由 dockview 画）：挂上了再接滚动和大小的监听
  const [mounted, setMounted] = useState(false);
  const attach = useCallback((node: HTMLDivElement | null) => {
    scroller.current = node;
    setMounted(node !== null);
  }, []);
  const stick = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [limit, setLimit] = useState(PAGE);
  /** 打开时已有的条目不播入场 */
  const initial = useRef<Set<string>>(undefined);
  if (folded && !initial.current) initial.current = new Set(folded.items.map((i) => i.key));

  /** 滚了或长了以后重新判断跟不跟着底（判断规则在 keepFollowing） */
  const lastTop = useRef(0);
  const lastHeight = useRef(0);
  /** 主人主动往上滚（滚轮 / 触摸 / 滚动条 / 翻页键）的有效窗口，防止折叠收起期间屏蔽真滚动 */
  const userScrollUpUntil = useRef(0);
  const markUserScrollUp = useCallback(() => {
    userScrollUpUntil.current = performance.now() + 250;
  }, []);
  const toBottom = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    // 跟到底的位置马上记下：滚动事件到之前主人往上翻一点，也认得出是往上翻
    lastTop.current = el.scrollTop;
    lastHeight.current = el.scrollHeight;
  }, []);
  const recheck = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const collapsing = Boolean(content.current?.querySelector('[data-slot="collapse-panel"][data-ending-style]'));
    const layoutShrinking = collapsing || el.scrollHeight < lastHeight.current;
    const userScrollUp = performance.now() < userScrollUpUntil.current;
    const next = keepFollowing(stick.current, lastTop.current, el, { layoutShrinking, userScrollUp });
    stick.current = next;
    if (next && layoutShrinking && el.scrollHeight - el.scrollTop - el.clientHeight >= 1) {
      el.scrollTop = el.scrollHeight;
    }
    lastTop.current = el.scrollTop;
    lastHeight.current = el.scrollHeight;
    setAtBottom(stick.current);
  }, []);
  const loaded = folded !== undefined;
  useLayoutEffect(() => {
    const el = scroller.current;
    const inner = content.current;
    if (!el || !inner || !loaded || !mounted) return;
    toBottom();
    // 不跟着底时内容缩到一屏放得下（收起卡片），也算回到底上
    const ro = new ResizeObserver(() => (stick.current ? toBottom() : recheck()));
    ro.observe(el);
    ro.observe(inner);
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) markUserScrollUp();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (e.clientX >= el.getBoundingClientRect().left + el.clientWidth) markUserScrollUp();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home") markUserScrollUp();
    };
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchmove", markUserScrollUp, { passive: true });
    el.addEventListener("pointerdown", onPointerDown, { passive: true });
    el.addEventListener("keydown", onKeyDown);
    return () => {
      ro.disconnect();
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchmove", markUserScrollUp);
      el.removeEventListener("pointerdown", onPointerDown);
      el.removeEventListener("keydown", onKeyDown);
    };
  }, [toBottom, recheck, markUserScrollUp, loaded, mounted]);

  const onScroll = () => {
    recheck();
    const top = scroller.current?.scrollTop ?? Number.POSITIVE_INFINITY;
    if (top < 300) setLimit((l) => (folded && l < folded.items.length ? l + PAGE : l));
  };
  const follow = () => {
    stick.current = true;
    setAtBottom(true);
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  };
  const items = folded ? folded.items.slice(-limit) : [];
  const fresh = (key: string) => !initial.current?.has(key);
  return { attach, content, onScroll, atBottom, follow, items, fresh, stick };
}

function Title({ meta, onRename }: { meta: SessionMeta; onRename(title: string): void }) {
  const { t } = useT();
  const [editing, setEditing] = useState(false);
  const title = meta.title || t("chat:untitled");
  if (!editing)
    return (
      <Tip label={t("chat:header.rename")} side="bottom">
        <button
          type="button"
          onDoubleClick={() => setEditing(true)}
          className="dm-press-row min-w-0 truncate rounded-md px-1 text-body font-semibold outline-none hover:bg-secondary/50 focus-visible:ring-2 focus-visible:ring-ring"
        >
          {title}
        </button>
      </Tip>
    );
  const done = (value: string | undefined) => {
    setEditing(false);
    if (value !== undefined && value.trim() !== meta.title) onRename(value.trim());
  };
  return (
    <input
      // biome-ignore lint/a11y/noAutofocus: 双击标题后就是要改它
      autoFocus
      defaultValue={meta.title}
      aria-label={t("chat:header.rename")}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => done(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) done(e.currentTarget.value);
        if (e.key === "Escape") done(undefined);
      }}
      className="h-6 min-w-0 flex-1 rounded-md bg-secondary px-1.5 text-body font-semibold outline-none ring-1 ring-primary/50 select-text"
    />
  );
}

/** 输入框上面的一行：工作中 N 秒 / 等你答复 / 正在启动；没事时留着位置不显示，输入框不跳 */
function StatusLine({ meta, folded, agent }: { meta: SessionMeta; folded: Folded | undefined; agent: string }) {
  const { t } = useT();
  const running = turnBusy(meta.status, folded?.running ?? false);
  const time = useDuration(running ? folded?.turnStart : undefined);
  const text =
    meta.status === "waiting"
      ? t("chat:status.waiting")
      : meta.status === "starting"
        ? t("chat:status.starting", { agent })
        : running
          ? t("chat:status.working", { duration: time ?? "" })
          : "";
  return (
    <div
      aria-live="polite"
      className={cn(
        "mx-auto flex h-6 w-full max-w-[760px] shrink-0 items-center gap-1.5 px-5.5 text-xs text-muted-foreground transition-opacity duration-(--dur-2)",
        text ? "opacity-100" : "opacity-0",
      )}
    >
      {meta.status === "waiting" ? (
        <i aria-hidden className="size-1.5 rounded-full bg-primary" />
      ) : (
        <LoaderCircle className="size-3 animate-spin" aria-hidden />
      )}
      <span className="tabular-nums">{text}</span>
    </div>
  );
}

export function ChatPanel({ sessionId, onGone }: { sessionId: string; onGone?: () => void }) {
  const { t } = useT();
  const projects = useProjects();
  const agents = useAgents();
  const { meta, listed, folded } = useChat(sessionId);
  const actions = useChatActions();
  const feed = useFeed(folded);
  const [env, setEnv] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const compact = useCompact();
  const workbench = useWorkbench(sessionId, panel);

  useEffect(() => {
    if (listed && !meta) onGone?.();
  }, [listed, meta, onGone]);
  useEffect(() => {
    if (!env) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setEnv(false);
    const down = (e: PointerEvent) => {
      const el = e.target as Element | null;
      if (!el?.closest?.("[data-chat-env]")) setEnv(false);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down);
    };
  }, [env]);

  const answer = useCallback((id: string, a: AskAnswer) => void actions.answer.run(id, a), [actions.answer.run]);
  const send = actions.send.run;
  const onSend = useCallback(
    async (text: string) => {
      feed.stick.current = true;
      return (await send(sessionId, text)) !== undefined;
    },
    [send, sessionId, feed.stick],
  );

  // 这个对话里的文件点开交给外壳的打开中介（adr-022 §5）；agent 正碰的文件顺带报一声，右边露着的页面可以跟
  // 只拿「打开」这一个动作（它是稳定的）：不订整个外壳上下文，App 重画时对话面板不陪着重画
  const open = useOpenTarget();
  const openTarget = useRef(open);
  openTarget.current = open;
  const projectId = meta?.projectId;
  const root = projects?.find((p) => p.id === projectId)?.path;
  const files = useMemo<ChatFiles | null>(
    () =>
      projectId
        ? {
            project: projectId,
            root,
            open: (target) => void openTarget.current({ target, source: "user", session: sessionId }),
          }
        : null,
    [projectId, root, sessionId],
  );
  const busy = meta ? turnBusy(meta.status, folded?.running ?? false) : false;
  const follow = busy && projectId && folded ? followTarget(folded.items, projectId, root) : undefined;
  const followRef = useRef(follow);
  followRef.current = follow;
  const followKey = follow?.key;
  useEffect(() => {
    if (!followKey) return;
    // 合批：agent 连着读一串文件时只跟最后停下的那个，不让右边一路闪过去
    const timer = setTimeout(() => {
      const now = followRef.current;
      if (now?.key === followKey) openTarget.current({ target: now.target, source: "follow", session: sessionId });
    }, FOLLOW_MS);
    return () => clearTimeout(timer);
  }, [followKey, sessionId]);

  // 轮末「本轮涉及 N 个文件」：流式进行中不算，只在工具调用数变了且本轮结束时算一次
  const turnSig = busy || !projectId || !folded ? "" : turnFilesKey(folded.items);
  const itemsRef = useRef(folded?.items);
  itemsRef.current = folded?.items;
  const touched = useMemo(
    () => (turnSig && projectId && itemsRef.current ? turnFiles(itemsRef.current, projectId, root) : EMPTY_TURN_FILES),
    [turnSig, projectId, root],
  );

  if (!meta)
    return (
      <div className="grid h-full place-items-center bg-background text-body text-muted-foreground">
        {!listed ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : t("chat:gone")}
      </div>
    );

  const project = projects?.find((p) => p.id === meta.projectId);
  const agentInfo = agents?.find((a) => a.id === meta.agent);
  const agent = agentInfo?.name ?? meta.agent;
  const running = turnBusy(meta.status, folded?.running ?? false);
  const pinned = pinnedPlan(folded, running);
  // 正文：对话 → 钉住的计划 → 状态行 → 输入框。有会话插件时放进工作台中间那一格，没有时直接画
  const body = (
    <>
      <div className="relative min-h-0 flex-1">
        <div
          ref={feed.attach}
          data-chat-feed
          onScroll={feed.onScroll}
          className={cn("h-full overflow-y-auto overscroll-contain", feed.atBottom && "[overflow-anchor:none]")}
        >
          <div ref={feed.content} className="mx-auto flex w-full max-w-[760px] flex-col gap-3 px-5 pt-5 pb-2">
            {!folded ? (
              <LoaderCircle className="mx-auto my-10 size-4 animate-spin text-muted-foreground" aria-hidden />
            ) : folded.items.length === 0 && !running ? (
              <p className="m-0 py-16 text-center text-body text-muted-foreground">
                {t("chat:empty", { project: project?.name ?? "", agent })}
              </p>
            ) : (
              feed.items.map((item) =>
                item === pinned ? null : (
                  <div
                    key={item.key}
                    className={cn(
                      // 不在视口里的条目不排版、不画：长对话里版面变宽变窄（菜单换档、拉窗口）只排看得见的几条
                      // （最小窗口 720 条换档中位 40ms/帧 → 13.3ms、0 慢帧，2026-12-04 实测）。
                      // 记住的高度给滚动条用；留 16px 不裁，卡片的阴影画得出来
                      "min-w-0 [content-visibility:auto] [contain-intrinsic-size:auto_96px] [overflow-clip-margin:16px]",
                      feed.fresh(item.key) && "animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards]",
                    )}
                  >
                    <ItemView
                      item={item}
                      root={project?.path}
                      answering={item.kind === "ask" && actions.answer.pending}
                      onAnswer={answer}
                    />
                  </div>
                ),
              )
            )}
            {touched.length > 0 ? <TurnFiles files={touched} /> : null}
          </div>
        </div>
        <Tip label={t("chat:composer.toBottom")} disabled={feed.atBottom}>
          <Button
            variant="secondary"
            size="icon-sm"
            aria-label={t("chat:composer.toBottom")}
            tabIndex={feed.atBottom ? -1 : 0}
            data-to-bottom={feed.atBottom ? "hidden" : "shown"}
            onClick={feed.follow}
            className={cn(
              "dm-touch-target absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow-tile ring-1 ring-border transition-[opacity,transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft)",
              feed.atBottom ? "pointer-events-none translate-y-1 opacity-0" : "opacity-100",
            )}
          >
            <ArrowDown />
          </Button>
        </Tip>
      </div>

      {pinned ? <PinnedPlan key={pinned.key} entries={pinned.entries} /> : null}
      <StatusLine meta={meta} folded={folded} agent={agent} />
      {meta.archivedAt !== undefined ? (
        <ArchivedBar onRestore={() => void actions.update.run(sessionId, { archived: false })} />
      ) : (
        <Composer
          agent={agent}
          running={running}
          ready={meta.status !== "starting" && !actions.send.pending}
          config={meta.config}
          usage={meta.usage}
          onSend={onSend}
          onCancel={() => void actions.cancel.run(sessionId)}
          onConfig={(id, value) => void actions.update.run(sessionId, { config: { id, value } })}
        />
      )}
    </>
  );
  return (
    <ChatFilesProvider value={files}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 快捷键开关工作台的视图，焦点在这个对话里才管 */}
      <div
        ref={panel}
        data-chat-panel={sessionId}
        onKeyDown={workbench.onKeyDown}
        className={cn(
          "@container relative flex h-full flex-col bg-background text-foreground",
          // 有工作台时由对话槽自己铺柔和光晕，避免在顶栏和对话区叠两层
          !(workbench.ready && workbench.views.length > 0 && projectId && !compact && workbench.initial) &&
            "[background-image:var(--panel-glow)]",
        )}
      >
        {!compact ? (
          <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border-strong px-3">
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
              <Title meta={meta} onRename={(title) => void actions.update.run(sessionId, { title })} />
              <span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-caption text-muted-foreground">
                {project ? (
                  <Tip label={project.name} side="bottom">
                    <span className="hidden min-w-0 max-w-44 truncate @[460px]:inline">{project.name}</span>
                  </Tip>
                ) : null}
                {project ? (
                  <span aria-hidden className="hidden shrink-0 @[460px]:inline">
                    ·
                  </span>
                ) : null}
                <Tip label={agent} side="bottom">
                  <span className="inline-flex shrink-0 items-center gap-1">
                    <AgentIcon icon={agentInfo?.icon} className="size-3.5 shrink-0" />
                    <span className="hidden @[380px]:inline">{agent}</span>
                  </span>
                </Tip>
              </span>
              {meta.status === "error" ? (
                <span className="shrink-0 rounded-full bg-destructive/12 px-2 text-caption text-destructive">
                  {t("chat:status.error")}
                </span>
              ) : null}
            </div>
            <WorkbenchBar
              views={workbench.views}
              open={workbench.open}
              inline={workbench.inline}
              onToggle={workbench.toggle}
              onReset={workbench.reset}
            />
            {workbench.views.length > 0 ? <span aria-hidden className="h-4 w-px shrink-0 bg-border" /> : null}
            <Tip label={t("chat:env.title")} side="bottom" disabled={env}>
              <Button
                data-chat-env=""
                variant="ghost"
                size="icon-sm"
                aria-label={t("chat:env.title")}
                aria-pressed={env}
                onClick={() => setEnv((v) => !v)}
                className={cn(
                  "dm-touch-target shrink-0 rounded-md",
                  env
                    ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                <Info />
              </Button>
            </Tip>
          </header>
        ) : workbench.views.length === 0 ? (
          <header className="flex min-h-11 shrink-0 items-center justify-between gap-2 border-b border-border-strong px-3">
            <span className="flex min-w-0 items-center gap-1.5 text-caption text-muted-foreground">
              <AgentIcon icon={agentInfo?.icon} className="size-3.5 shrink-0" />
              <span className="truncate">{[project?.name, agent].filter(Boolean).join(" · ")}</span>
            </span>
            <Tip label={t("chat:env.title")} side="bottom" disabled={env}>
              <Button
                data-chat-env=""
                variant="ghost"
                size="icon"
                aria-label={t("chat:env.title")}
                aria-pressed={env}
                onClick={() => setEnv((v) => !v)}
                className={cn(
                  "size-11 shrink-0 rounded-lg",
                  env
                    ? "bg-primary-soft text-primary-text ring-1 ring-inset ring-primary-border hover:bg-primary-hover hover:text-primary-text"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground",
                )}
              >
                <Info className="size-4" />
              </Button>
            </Tip>
          </header>
        ) : null}
        <div data-chat-env="" className="contents">
          <Environment id={sessionId} open={env} onReveal={() => void actions.revealProject.run(meta.projectId)} />
        </div>

        {!workbench.ready ? (
          <div className="min-h-0 flex-1" />
        ) : workbench.views.length > 0 && projectId ? (
          compact ? (
            <CompactWorkbench
              session={sessionId}
              project={projectId}
              views={workbench.views}
              controls={workbench.controls}
              onOpenChange={workbench.setOpen}
              envOpen={env}
              onToggleEnv={() => setEnv((v) => !v)}
            >
              {body}
            </CompactWorkbench>
          ) : workbench.initial ? (
            <Workbench
              session={sessionId}
              project={projectId}
              views={workbench.views}
              initial={workbench.initial}
              controls={workbench.controls}
              onOpenChange={workbench.setOpen}
            >
              {body}
            </Workbench>
          ) : (
            body
          )
        ) : (
          body
        )}
      </div>
    </ChatFilesProvider>
  );
}

/** 归档的对话：输入框的位置换成一条说明和「取消归档」（参考 Claude 桌面版），取消后输入框回来 */
function ArchivedBar({ onRestore }: { onRestore(): void }) {
  const { t } = useT();
  const label = t("chat:archived.restore");
  return (
    <div className="shrink-0 px-4 pb-3" data-chat-archived>
      <div className="mx-auto flex w-full max-w-[760px] animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards] items-center gap-2.5 rounded-xl bg-card/80 py-2 pr-2 pl-3.5 shadow-tile ring-1 ring-border">
        <Archive className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p className="m-0 min-w-0 flex-1 text-body text-muted-foreground">{t("chat:archived.note")}</p>
        <Button
          variant="secondary"
          size="sm"
          aria-label={label}
          onClick={onRestore}
          className="dm-touch-target h-7 gap-1.5 rounded-md px-2.5 text-xs"
        >
          <ArchiveRestore className="size-3.5" />
          <span>{label}</span>
        </Button>
      </div>
    </div>
  );
}

/** dockview 面板：面板 id 是 chat:<对话 id> */
export function ChatPanelContent({ api }: IDockviewPanelProps) {
  const id = sessionIdFromPanel(api.id);
  const close = useCallback(() => api.close(), [api]);
  return id ? <ChatPanel sessionId={id} onGone={close} /> : null;
}
