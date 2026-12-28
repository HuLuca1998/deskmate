import { useQueryClient } from "@tanstack/react-query";
import type { IDockviewPanelProps } from "dockview-react";
import { ArrowDown, CornerLeftUp, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import type { Attachment } from "../../../../server/src/contract/chat/attachments.ts";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import type { ChatItem } from "../../../../server/src/contract/chat/fold.ts";
import type { QueuedSay } from "../../../../server/src/contract/chat/views.ts";
import type { OpenTarget } from "../../../../server/src/contract/open.ts";
import { pathKind } from "../../api/chat.ts";
import { AgentIcon } from "../../components/agent-icon.tsx";
import { LoadFailed } from "../../components/load-failed.tsx";
import { useGroupToolsSlot } from "../../components/shell/group-tools.ts";
import { useOpenPanel, useOpenTarget } from "../../components/shell/shell-context.ts";
import { Tip, TipButton } from "../../components/tooltip.tsx";
import { useAgents, useChat, useChatActions, useProjects } from "../../hooks/use-chat.ts";
import { useGoal } from "../../hooks/use-dispatch.ts";
import { useT } from "../../i18n/use-t.ts";
import { qk } from "../../lib/query-keys.ts";
import { DropOverlay, useDropZone } from "./attach/drop-zone.tsx";
import { ArchivedBar, ChatTitle, StatusLine } from "./chat-bars.tsx";
import { onChatAction } from "./chat-bus.ts";
import {
  chatPanelId,
  pinnedPlan,
  replyEnds,
  sessionIdFromPanel,
  stopsAfterError,
  turnBusy,
  waitingToolIds,
} from "./chat-panels.ts";
import { Composer, type ComposerHandle } from "./composer.tsx";
import { ItemView, RefillComposer, Resend } from "./items.tsx";
import { followTarget, type TurnFile, turnFiles, turnFilesKey } from "./open-file.ts";
import { type ChatFiles, ChatFilesProvider } from "./open-file-context.tsx";
import { PinnedPlan, PlanLive } from "./plan.tsx";
import { Suggestions } from "./suggestions.tsx";
import { WaitingTools } from "./tools.tsx";
import { TurnFiles } from "./turn-files.tsx";
import { useFeed } from "./use-feed.ts";
import { useWorkbench } from "./workbench/use-workbench.ts";
import { Workbench } from "./workbench/workbench.tsx";
import { WorkbenchToggle } from "./workbench/workbench-bar.tsx";

/**
 * 对话面板（adr-017，product.md 第 90 条）：顶栏 → 对话 → 状态行 → 输入框；环境信息浮在右上角。
 * 有会话插件时顶栏下面是工作台（adr-023）：对话在中间，插件的视图停靠在左、右、下。
 * 不抖的几条：条目只往后加、原地变，新来的淡入（transform/opacity）；贴着底部时内容一长就同一帧跟到底
 * （ResizeObserver 在画之前回调）；「工作中」在输入框上面固定的一行里，不在对话里跳来跳去；
 * 长对话只画最后一段，往上翻到顶再多画一段，位置靠浏览器的滚动锚定保持。
 */

/** 跟随 agent 的合批时间（设计稿 A 第 5 条） */
const FOLLOW_MS = 400;
const EMPTY_TURN_FILES: readonly TurnFile[] = [];
/** 没有排着的话时给输入框的同一个空数组：每次渲染新建一个的话它的 effect 会白跑 */
const NO_QUEUE: readonly QueuedSay[] = [];

export function ChatPanel({
  sessionId,
  onGone,
  toolsSlot,
  active = true,
}: {
  sessionId: string;
  /** 在 dockview 里：这一栏是不是眼下的那一栏；不在 dockview 里一直是 */
  active?: boolean;
  onGone?: () => void;
  /** 在 dockview 里：分组标题栏右边的挂点（没显示时是 null）；不在 dockview 里不传 */
  toolsSlot?: HTMLElement | null;
}) {
  const { t } = useT();
  const projects = useProjects();
  const agents = useAgents();
  const { meta, listed, folded, failed, retrying, retry } = useChat(sessionId);
  const actions = useChatActions();
  const feed = useFeed(folded);
  const panel = useRef<HTMLDivElement>(null);
  const composer = useRef<ComposerHandle>(null);
  // 拖文件进对话（adr-033）：整个面板都能放，交给输入框；归档了没有输入框，不接
  const drop = useDropZone(
    (files, folders) => composer.current?.drop(files, folders),
    meta !== undefined && meta.archivedAt === undefined,
  );
  const refill = useCallback((text: string, files: readonly Attachment[]) => composer.current?.fill(text, files), []);
  // 插件视图请它滚到一处、往输入框里放一段话（adr-037 §7）
  const reveal = feed.reveal;
  useEffect(
    () => onChatAction(sessionId, { reveal, draft: (text) => composer.current?.append(text) }),
    [sessionId, reveal],
  );
  const isMain = meta !== undefined && meta.parent === undefined;
  const workbench = useWorkbench(sessionId, isMain);
  const openPanel = useOpenPanel();
  const goalStatus = useGoal(isMain ? sessionId : undefined).goal?.status;

  // 目标等主人认可或空转停下时，在工作台开关挂一个状态点提醒，不自己弹开挡住对话
  const attention = goalStatus === "claimed" || goalStatus === "blocked" ? goalStatus : undefined;

  useEffect(() => {
    if (listed && !meta) onGone?.();
  }, [listed, meta, onGone]);

  const answer = useCallback((id: string, a: AskAnswer) => void actions.answer.run(id, a), [actions.answer.run]);
  const send = actions.send.run;
  const onSend = useCallback(
    async (text: string, files: readonly Attachment[]) => {
      feed.stick.current = true;
      return (await send(sessionId, text, files)) !== undefined;
    },
    [send, sessionId, feed.stick],
  );
  const steerRun = actions.steer.run;
  const onSteer = useCallback(
    async (text: string, files: readonly Attachment[]) => (await steerRun(sessionId, text, files)) !== undefined,
    [steerRun, sessionId],
  );
  const queueRun = actions.queue.run;
  const onQueue = useCallback(
    async (text: string, files: readonly Attachment[], at?: number) =>
      (await queueRun(sessionId, text, files, at)) !== undefined,
    [queueRun, sessionId],
  );
  const takeRun = actions.take.run;
  const onTake = useCallback((item?: string) => takeRun(sessionId, item), [takeRun, sessionId]);
  const resend = useCallback((text: string, files: readonly Attachment[]) => void onSend(text, files), [onSend]);

  // 这个对话里的文件点开交给外壳的打开中介（adr-022 §5）；agent 正碰的文件顺带报一声，右边露着的页面可以跟
  // 只拿「打开」这一个动作（它是稳定的）：不订整个外壳上下文，App 重画时对话面板不陪着重画
  const open = useOpenTarget();
  const openTarget = useRef(open);
  openTarget.current = open;
  const queryClient = useQueryClient();
  const projectId = meta?.projectId;
  const root = projects?.find((p) => p.id === projectId)?.path;
  const files = useMemo<ChatFiles | null>(
    () =>
      projectId
        ? {
            project: projectId,
            root,
            open: (target) => {
              const send = (t: OpenTarget) => openTarget.current({ target: t, source: "user", session: sessionId });
              // 点的是文件夹就交给文件树展开它，别塞给预览当文件读（2026-12-14 用户截图：「明明是一个文件夹，打开的不是文件树，而是文件预览」）
              if (target.kind !== "file" || target.line !== undefined) return void send(target);
              // 和链接画图标用的同一份缓存：链接已经问过就不再问
              void queryClient
                .fetchQuery({
                  queryKey: qk.pathKind(target.project, target.path),
                  queryFn: () => pathKind(target.project, target.path),
                  staleTime: 30_000,
                })
                .catch(() => "file" as const)
                .then((kind) =>
                  send(kind === "dir" ? { kind: "folder", project: target.project, path: target.path } : target),
                );
            },
          }
        : null,
    [projectId, root, sessionId, queryClient],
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

  // 流式时每一批都叠出新的条目数组：直接拿它算 Set 的话每批都是新对象，所有工具行都绕过 memo 重画一遍。
  // 先收成一个稳定的键（等着的那几个工具没变，键就不变），再由键建 Set
  const waitingKey = useMemo(
    () =>
      [...waitingToolIds(folded?.items ?? [])]
        .map(([id, who]) => `${who}\t${id}`)
        .sort()
        .join("\n"),
    [folded?.items],
  );
  const waitingTools = useMemo(
    () =>
      new Map(
        (waitingKey ? waitingKey.split("\n") : []).map((line): [string, "owner" | "lead"] => [
          line.slice(line.indexOf("\t") + 1),
          line.startsWith("lead\t") ? "lead" : "owner",
        ]),
      ),
    [waitingKey],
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
  // 一遍扫过去；传给每条的是布尔，不影响条目的 memo
  const ends = replyEnds(feed.items, running);
  const bareStops = stopsAfterError(feed.items);
  // 还没说过话：标题、输入框、建议排在正中间（上面的对话区和下面的建议条各占一半剩下的高度），
  // 输入框还是同一个、不换位置重挂；说出第一句后下面那条撤掉，输入框落回底部
  const empty =
    folded !== undefined &&
    folded.items.length === 0 &&
    !running &&
    meta.parent === undefined &&
    meta.archivedAt === undefined;
  // 正文：对话 → 钉住的计划 → 状态行 → 输入框。目标和任务总览是工作台里的视图（product.md 第 145 条 2026-12-16），
  // 有工作台时正文放进中间那一格，没有时直接画
  const body = (
    <>
      <div className="relative min-h-0 flex-1">
        <div
          ref={feed.attach}
          data-chat-feed
          onScroll={feed.onScroll}
          className={cn("h-full overflow-y-auto overscroll-contain", feed.atBottom && "[overflow-anchor:none]")}
        >
          <div
            ref={feed.content}
            className={cn(
              "mx-auto flex w-full max-w-[760px] flex-col gap-3 px-5 pt-5 pb-2",
              empty && "min-h-full justify-end",
            )}
          >
            {!folded && failed ? (
              <LoadFailed onRetry={retry} busy={retrying} className="my-6" />
            ) : !folded ? (
              <LoaderCircle className="mx-auto my-10 size-4 animate-spin text-muted-foreground" aria-hidden />
            ) : folded.items.length === 0 && !running ? (
              <p
                data-chat-empty
                className="m-0 px-6 pb-4 animate-[enter-fade_var(--dur-3)_var(--ease-out-soft)_backwards] text-center text-display font-medium tracking-[-0.01em] text-balance text-foreground/85"
              >
                {t("chat:empty", { project: project?.name ?? "", agent })}
              </p>
            ) : (
              <RefillComposer.Provider value={refill}>
                <Resend.Provider value={running ? null : resend}>
                  <WaitingTools.Provider value={waitingTools}>
                    <PlanLive.Provider value={running}>
                      {feed.items.map((item) =>
                        item === pinned ? null : (
                          <div
                            key={item.key}
                            data-item={item.key}
                            className={cn(
                              // 不在视口里的条目不排版、不画：长对话里版面变宽变窄（菜单换档、拉窗口）只排看得见的几条
                              // （最小窗口 720 条换档中位 40ms/帧 → 13.3ms、0 慢帧，2026-12-04 实测）。
                              // 记住的高度给滚动条用；留 16px 不裁，卡片的阴影画得出来
                              "min-w-0 [content-visibility:auto] [contain-intrinsic-size:auto_96px] [overflow-clip-margin:16px]",
                              feed.fresh(item.key) &&
                                "animate-[enter-fade_var(--dur-2)_var(--ease-out-soft)_backwards]",
                            )}
                          >
                            <ItemView
                              item={item}
                              sessionId={sessionId}
                              // 工具卡里的路径按对话自己的工作区截短（在工作区里干时），不然是一长串绝对路径
                              root={meta?.cwd ?? project?.path}
                              answering={item.kind === "ask" && actions.answer.pending}
                              onAnswer={answer}
                              replyEnd={ends.has(item.key)}
                              question={askedBy(ends.get(item.key))}
                              bare={bareStops.has(item.key)}
                            />
                          </div>
                        ),
                      )}
                    </PlanLive.Provider>
                  </WaitingTools.Provider>
                </Resend.Provider>
              </RefillComposer.Provider>
            )}
            {touched.length > 0 ? <TurnFiles files={touched} /> : null}
          </div>
        </div>
        <TipButton
          label={t("chat:composer.toBottom")}
          tipDisabled={feed.atBottom}
          variant="secondary"
          size="icon-sm"
          tabIndex={feed.atBottom ? -1 : 0}
          data-to-bottom={feed.atBottom ? "hidden" : "shown"}
          onClick={feed.follow}
          className={cn(
            "absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full shadow-tile ring-1 ring-border transition-[opacity,transform,translate,scale] duration-(--dur-2) ease-(--ease-out-soft)",
            feed.atBottom ? "pointer-events-none translate-y-1 opacity-0 motion-reduce:translate-y-0" : "opacity-100",
          )}
        >
          <ArrowDown />
        </TipButton>
      </div>

      {pinned ? <PinnedPlan key={pinned.key} entries={pinned.entries} /> : null}
      <StatusLine meta={meta} folded={folded} agent={agent} />
      {meta.archivedAt !== undefined ? (
        <ArchivedBar onRestore={() => void actions.update.run(sessionId, { archived: false })} />
      ) : (
        <Composer
          handle={composer}
          key={sessionId}
          sessionId={sessionId}
          active={active}
          agent={agent}
          running={running}
          ready={meta.status !== "starting" && !actions.send.pending}
          queued={meta.queued ?? NO_QUEUE}
          queueHeld={meta.queueHeld ?? false}
          onQueue={onQueue}
          onTake={onTake}
          config={meta.config}
          usage={meta.usage}
          compactAt={meta.compactAt}
          onCompactAt={(compactAt) => void actions.update.run(sessionId, { compactAt })}
          onSend={onSend}
          onSteer={onSteer}
          onCancel={() => void actions.cancel.run(sessionId)}
          onConfig={(id, value) => void actions.update.run(sessionId, { config: { id, value } })}
        />
      )}
      {empty ? (
        <div data-chat-empty-below className="min-h-0 flex-1 basis-0 overflow-hidden px-6 pt-3">
          <Suggestions onPick={(text) => composer.current?.fill(text)} />
        </div>
      ) : null}
    </>
  );
  /** 桌面的顶栏内容：在 dockview 里挂到分组标题那一行右边（标题已由分组标题写了），不在时自己画一行 */
  const deskBar = (inDock: boolean) => (
    <>
      <div className={cn("flex min-w-0 items-center gap-2 overflow-hidden", !inDock && "flex-1")}>
        {inDock ? null : <ChatTitle meta={meta} onRename={(title) => void actions.update.run(sessionId, { title })} />}
        <span className="flex min-w-0 items-center gap-1.5 overflow-hidden text-caption text-muted-foreground">
          {project ? (
            <Tip label={project.name} side="bottom">
              <span className="hidden min-w-0 max-w-44 truncate @[820px]:inline">{project.name}</span>
            </Tip>
          ) : null}
          {project ? (
            <span aria-hidden className="hidden shrink-0 @[820px]:inline">
              ·
            </span>
          ) : null}
          <Tip label={agent} side="bottom">
            <span className="inline-flex shrink-0 items-center gap-1">
              <AgentIcon icon={agentInfo?.icon} className="size-3.5 shrink-0" />
              <span className="hidden @[640px]:inline">{agent}</span>
            </span>
          </Tip>
        </span>
        {meta.role ? (
          <span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 font-mono text-2xs text-muted-foreground">
            {meta.role}
          </span>
        ) : null}
        {meta.parent !== undefined ? (
          <TipButton
            label={t("dispatch:tasks.backToParent")}
            side="bottom"
            variant="ghost"
            size="icon-xs"
            data-subsession-back=""
            onClick={() => openPanel(chatPanelId(meta.parent as string))}
            className="shrink-0 rounded-md text-muted-foreground hover:text-foreground"
          >
            <CornerLeftUp />
          </TipButton>
        ) : null}
        {meta.status === "error" ? (
          <span className="shrink-0 rounded-full bg-destructive/12 px-2 text-caption text-destructive">
            {t("chat:status.error")}
          </span>
        ) : null}
      </div>
      <WorkbenchToggle views={workbench.views} open={workbench.open} attention={attention} onPick={workbench.toggle} />
    </>
  );
  return (
    <ChatFilesProvider value={files}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 快捷键开关工作台的视图，焦点在这个对话里才管 */}
      <div
        ref={panel}
        data-chat-panel={sessionId}
        data-chat-subsession={meta.parent !== undefined ? "" : undefined}
        onKeyDown={workbench.onKeyDown}
        {...drop.props}
        className={cn(
          "@container relative flex h-full flex-col bg-background text-foreground",
          // 有工作台时由对话槽自己铺柔和光晕，避免在顶栏和对话区叠两层
          !(workbench.ready && workbench.views.length > 0 && projectId && workbench.initial) &&
            "[background-image:var(--panel-glow)]",
        )}
      >
        {toolsSlot !== undefined ? (
          toolsSlot ? (
            createPortal(<div className="flex min-w-0 items-center gap-1.5 pr-1">{deskBar(true)}</div>, toolsSlot)
          ) : null
        ) : (
          <header className="flex h-10 shrink-0 items-center gap-2 border-b border-border-strong px-3">
            {deskBar(false)}
          </header>
        )}

        <DropOverlay show={drop.over} />
        {!workbench.ready ? (
          <div className="min-h-0 flex-1" />
        ) : workbench.views.length > 0 && projectId && workbench.initial ? (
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
        )}
      </div>
    </ChatFilesProvider>
  );
}

/** dockview 面板：面板 id 是 chat:<对话 id> */
export function ChatPanelContent({ api }: IDockviewPanelProps) {
  const id = sessionIdFromPanel(api.id);
  const close = useCallback(() => api.close(), [api]);
  const toolsSlot = useGroupToolsSlot(api);
  const [active, setActive] = useState(api.isActive);
  useEffect(() => {
    setActive(api.isActive);
    const off = api.onDidActiveChange((e) => setActive(e.isActive));
    return () => off.dispose();
  }, [api]);
  return id ? <ChatPanel sessionId={id} onGone={close} toolsSlot={toolsSlot} active={active} /> : null;
}

/** 一轮回答对应的那条主人的话（replyEnds 给的一定是 user，这里收窄类型） */
function askedBy(item: ChatItem | undefined): Extract<ChatItem, { kind: "user" }> | undefined {
  return item?.kind === "user" ? item : undefined;
}
