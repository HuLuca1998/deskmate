import type { IDockviewPanelProps } from "dockview-react";
import { ArrowDown, LoaderCircle, MessageSquare } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AskAnswer } from "../../../../server/src/contract/chat/events.ts";
import { useAgents, useChat, useChatActions, useProjects, useSessions } from "../../hooks/use-chat.ts";
import { useT } from "../../i18n/use-t.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { ChatComposer } from "./chat-composer.tsx";
import { ChatHeader } from "./chat-header.tsx";
import { sessionIdFromPanel } from "./chat-panels.ts";
import { ChatRowView, WorkingRow } from "./chat-rows.tsx";
import { EnvironmentCard } from "./environment-card.tsx";

const BOTTOM_THRESHOLD = 72;

interface ChatPanelProps {
  sessionId: string;
  onGone?: () => void;
}

/**
 * 对话面板主视图（docs/adr-017-对话与项目.md，product.md 第 90 条）：
 * 顶栏 → 消息流（含智能跟随滚动与回到底部按钮）→ 底部输入区；右上角叠加可收起的环境信息浮层。
 */
export function ChatPanel({ sessionId, onGone }: ChatPanelProps) {
  const { t } = useT();
  const sessions = useSessions();
  const projects = useProjects();
  const agents = useAgents();
  const { meta, folded, rows } = useChat(sessionId);
  const actions = useChatActions();

  const [envOpen, setEnvOpen] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const feedRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  // 对话清单加载后若此对话已被删，自行关闭面板
  useEffect(() => {
    if (sessions !== undefined && !meta) onGone?.();
  }, [sessions, meta, onGone]);

  // Esc 收起右上角环境浮层
  useEffect(() => {
    if (!envOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setEnvOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [envOpen]);

  const scrollToBottom = useCallback((smooth: boolean) => {
    const el = feedRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth && !reducedMotion() ? "smooth" : "auto",
    });
    stickRef.current = true;
    setAtBottom(true);
  }, []);

  const handleScroll = useCallback(() => {
    const el = feedRef.current;
    if (!el) return;
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_THRESHOLD;
    stickRef.current = near;
    setAtBottom((prev) => (prev === near ? prev : near));
  }, []);

  // 流式内容更新时若仍在底部附近则自动跟到底（用 instant 避免流式抖动）
  const streamSignature = useMemo(() => {
    const last = folded?.items[folded.items.length - 1];
    const tailLen = last && "text" in last ? last.text.length : last && "output" in last ? last.output.length : 0;
    return `${folded?.count ?? 0}:${rows.length}:${tailLen}:${folded?.running ? 1 : 0}`;
  }, [folded, rows.length]);

  useEffect(() => {
    if (!streamSignature || !stickRef.current) return;
    const el = feedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [streamSignature]);

  const handleAnswer = useCallback(
    (id: string, answer: AskAnswer) => {
      void actions.answer.run(id, answer);
    },
    [actions.answer],
  );

  const handleSend = useCallback(
    async (text: string) => {
      stickRef.current = true;
      setAtBottom(true);
      const res = await actions.send.run(sessionId, text);
      return res !== undefined;
    },
    [actions.send, sessionId],
  );

  if (sessions === undefined || !meta) {
    return (
      <div className="grid h-full place-items-center bg-background text-xs text-muted-foreground">
        {sessions === undefined ? (
          <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
        ) : (
          <span>{t("chat:gone")}</span>
        )}
      </div>
    );
  }

  const projectName = projects?.find((p) => p.id === meta.projectId)?.name;
  const agentName = agents?.find((a) => a.id === meta.agent)?.name ?? meta.agent;
  const running = Boolean(folded?.running || meta.status === "running");
  const lastItem = folded?.items[folded.items.length - 1];
  const lastIsActiveThought = lastItem?.kind === "thought" && lastItem.end === undefined;
  const showWorking = Boolean(folded?.running && !lastIsActiveThought);
  const showEmpty = folded !== undefined && rows.length === 0 && !running;
  const scrollLabel = t("chat:composer.scrollToBottom");

  return (
    <div className="relative flex h-full flex-col overflow-hidden bg-background text-foreground [background-image:var(--panel-glow)]">
      <ChatHeader
        meta={meta}
        agentName={agentName}
        envOpen={envOpen}
        renaming={actions.update.pending}
        onRename={(title) => void actions.update.run(sessionId, { title })}
        onToggleEnv={() => setEnvOpen((v) => !v)}
      />

      <EnvironmentCard
        sessionId={sessionId}
        open={envOpen}
        onClose={() => setEnvOpen(false)}
        onRevealProject={() => void actions.revealProject.run(meta.projectId)}
      />

      {/* 消息流区域 */}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div ref={feedRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
          {folded === undefined ? (
            <div className="grid h-full place-items-center text-muted-foreground">
              <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />
            </div>
          ) : showEmpty ? (
            <div className="mx-auto flex h-full max-w-md flex-col items-center justify-center gap-3 text-center">
              <span className="grid size-11 place-items-center rounded-2xl bg-secondary/80 text-muted-foreground shadow-[inset_0_0_0_1px_var(--border)]">
                <MessageSquare className="size-5" aria-hidden />
              </span>
              <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                {projectName
                  ? t("chat:empty.prompt", { project: projectName, agent: agentName })
                  : t("chat:empty.promptFallback", { agent: agentName })}
              </p>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-[760px] flex-col gap-3.5 pb-4">
              {rows.map((row) => (
                <ChatRowView
                  key={row.kind === "group" ? row.key : row.item.key}
                  row={row}
                  answerPending={actions.answer.pending}
                  onAnswer={handleAnswer}
                />
              ))}
              {showWorking ? <WorkingRow start={folded.turnStart} /> : null}
            </div>
          )}
        </div>

        {/* 主人往上翻时右下角浮出「回到底部」图标按钮（纯 transform + opacity） */}
        <div
          className={cn(
            "pointer-events-none absolute right-5 bottom-3 z-20 transition-[opacity,transform] duration-(--dur-2) ease-(--ease-out-soft) motion-reduce:transition-none",
            atBottom ? "translate-y-2 scale-90 opacity-0" : "pointer-events-auto translate-y-0 scale-100 opacity-100",
          )}
        >
          <Button
            variant="secondary"
            size="icon-sm"
            title={scrollLabel}
            aria-label={scrollLabel}
            tabIndex={atBottom ? -1 : 0}
            onClick={() => scrollToBottom(true)}
            className="rounded-full bg-popover/95 shadow-tile ring-1 ring-border hover:bg-accent"
          >
            <ArrowDown className="size-4" />
          </Button>
        </div>
      </div>

      <ChatComposer
        agentName={agentName}
        running={running}
        starting={meta.status === "starting"}
        sending={actions.send.pending}
        cancelling={actions.cancel.pending}
        updatingConfig={actions.update.pending}
        config={meta.config}
        usage={meta.usage}
        onSend={handleSend}
        onCancel={() => void actions.cancel.run(sessionId)}
        onChangeConfig={(id, value) => void actions.update.run(sessionId, { config: { id, value } })}
      />
    </div>
  );
}

/** dockview 面板入口：按面板 id（chat:<对话 id>）拆出 sessionId 渲染对话 */
export function ChatPanelContent({ api }: IDockviewPanelProps) {
  const { t } = useT();
  const sessionId = sessionIdFromPanel(api.id);
  const close = useCallback(() => api.close(), [api]);
  if (!sessionId) {
    return (
      <div className="grid h-full place-items-center bg-background text-xs text-muted-foreground">{t("chat:gone")}</div>
    );
  }
  return <ChatPanel sessionId={sessionId} onGone={close} />;
}
