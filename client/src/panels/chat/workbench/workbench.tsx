import { useQueryClient } from "@tanstack/react-query";
import {
  type DockviewApi,
  type DockviewPanelApi,
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewHeaderActionsProps,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from "dockview-react";
import { type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  type Dock,
  WORKBENCH_CHAT,
  type WorkbenchSlot,
  type WorkbenchState,
} from "../../../../../server/src/contract/workbench.ts";
import { saveWorkbench } from "../../../api/dock.ts";
import { useT } from "../../../i18n/use-t.ts";
import { DUR, EASE } from "../../../lib/motion.ts";
import { qk } from "../../../lib/query-keys.ts";
import { reducedMotion } from "../../../lib/reduced-motion.ts";
import { dropWaiting, registerWorkbench } from "./bus.ts";
import { Scope, type WorkbenchScope } from "./scope.ts";
import { CHAT_MIN, dockOf, planOpen, reconcileAutoCollapse, slotOf, VIEW_MIN } from "./slots.ts";
import { useSashUx } from "./use-sash-ux.ts";
import { ViewPaneBody } from "./view-pane.tsx";
import type { SessionView } from "./views.ts";
import { WorkbenchGroupActions, WorkbenchTab } from "./workbench-headers.tsx";
import { type OverlayState, WorkbenchOverlay } from "./workbench-overlay.tsx";

/**
 * 会话工作台（docs/adr-023-会话工作台.md）：对话面板里面自己的一个 dockview。
 * - 对话在中间，锁住、不画页签、拒绝视图拖入对话中间；
 * - 宽屏时工具视图停靠在左、右、下，单视图为标题、多视图为页签；
 * - 中等宽度或对话让不出空间时，视图改作盖层从对应边滑入（点遮罩或按 Esc 收回）；
 * - 窗口变窄自动收起的视图记在内存，再拉宽放得下时自动恢复（主人手动动过的不再擅自弹回）。
 */

const SAVE_MS = 400;

/** dockview 用 portal 把面板画在同一棵 React 树里：对话的内容经上下文递进来 */
function ChatSlot(_props: IDockviewPanelProps) {
  return (
    <div
      data-workbench-chat=""
      className="flex h-full min-h-0 flex-col bg-background [background-image:var(--panel-glow)]"
    >
      {useContext(Scope)?.chat}
    </div>
  );
}

function ViewPane({ api }: IDockviewPanelProps) {
  const scope = useContext(Scope);
  const view = scope?.views.get(api.id);
  if (!scope || !view) return <div className="h-full bg-surface-tool" />;
  return <ViewPaneBody session={scope.session} project={scope.project} view={view} />;
}

function TabRenderer(props: IDockviewPanelHeaderProps) {
  return <WorkbenchTab {...props} scope={useContext(Scope)} />;
}

function GroupActionsRenderer(props: IDockviewHeaderActionsProps) {
  return <WorkbenchGroupActions {...props} scope={useContext(Scope)} />;
}

const COMPONENTS = { chat: ChatSlot, view: ViewPane };
const boxOf = (api: DockviewPanelApi) => api.group.element.getBoundingClientRect();

/** 对话那一组：别的页签叠不进来、不画标签栏、标记 data-wb-chat 保持主角底色 */
function lockChat(api: DockviewApi): void {
  const group = api.getPanel(WORKBENCH_CHAT)?.group;
  if (!group) return;
  group.locked = true;
  group.header.hidden = true;
  group.element.setAttribute("data-wb-chat", "");
}

export interface WorkbenchControls {
  /** 开着就关（记住位置），关着就开回原处（或以盖层滑入） */
  toggle(key: string): void;
  /** 开（已开着就切到前面） */
  show(key: string): void;
  /** 回到只有对话：关掉所有停靠与盖层视图，位置记忆留着 */
  reset(): void;
}

interface WorkbenchProps {
  session: string;
  project: string;
  views: readonly SessionView[];
  /** 存着的版面；只在挂上时读一次 */
  initial: WorkbenchState;
  controls: { current: WorkbenchControls | undefined };
  /** 开着哪些视图变了（含停靠与盖层，顶栏的开关要亮灭） */
  onOpenChange(open: ReadonlySet<string>): void;
  children: ReactNode;
}

export function Workbench(props: WorkbenchProps) {
  const { session, project, controls } = props;
  const { t } = useT();
  const queryClient = useQueryClient();
  const apiRef = useRef<DockviewApi | undefined>(undefined);
  const host = useRef<HTMLDivElement>(null);
  const slots = useRef<Record<string, WorkbenchSlot>>({ ...props.initial.slots });
  const initial = useRef(props.initial);
  const views = useMemo(() => new Map(props.views.map((v) => [v.key, v])), [props.views]);
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const onOpenChange = useRef(props.onOpenChange);
  onOpenChange.current = props.onOpenChange;
  /** 因窗口拉窄而被自动收起的视图（仅内存，不持久化） */
  const autoCollapsed = useRef<string[]>([]);
  /** 正在播关闭淡出的停靠视图，防止连点重复关 */
  const closing = useRef(new Set<string>());
  /** 中等宽度或空间不足时盖在对话上的视图 */
  const [overlay, setOverlay] = useState<OverlayState | null>(null);
  const overlayRef = useRef<OverlayState | null>(null);
  overlayRef.current = overlay;

  const snapshot = useCallback((): WorkbenchState | undefined => {
    const api = apiRef.current;
    if (!api) return undefined;
    const hasViews = api.panels.some((p) => p.id !== WORKBENCH_CHAT);
    return { v: 1, slots: { ...slots.current }, ...(hasViews ? { layout: api.toJSON() as never } : {}) };
  }, []);

  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flush = useCallback(() => {
    clearTimeout(saveTimer.current);
    saveTimer.current = undefined;
    const state = snapshot();
    if (!state) return;
    queryClient.setQueryData(qk.workbench(session), state);
    void saveWorkbench(session, state).catch(() => {});
  }, [queryClient, session, snapshot]);

  const report = useCallback((nextOverlay?: OverlayState | null) => {
    const api = apiRef.current;
    const ids = new Set(api ? api.panels.map((p) => p.id).filter((id) => id !== WORKBENCH_CHAT) : []);
    const activeOverlay = nextOverlay === undefined ? overlayRef.current : nextOverlay;
    if (activeOverlay) ids.add(activeOverlay.view.key);
    onOpenChange.current(ids);
  }, []);

  const dismissOverlay = useCallback(() => {
    if (!overlayRef.current) return;
    overlayRef.current = null;
    setOverlay(null);
    report(null);
  }, [report]);

  const forgetAutoCollapsed = useCallback((key: string) => {
    autoCollapsed.current = autoCollapsed.current.filter((id) => id !== key);
  }, []);

  const closeDockedNow = useCallback((key: string) => {
    const api = apiRef.current;
    const panel = api?.getPanel(key);
    const chat = api?.getPanel(WORKBENCH_CHAT);
    if (!panel) return;
    if (!chat) return panel.api.close();
    const chatBox = boxOf(chat.api);
    slots.current[key] = slotOf(boxOf(panel.api), chatBox);
    // 关掉后空出来的地方全还给对话，其余停靠组维持原大小
    const others = new Map(
      api?.panels
        .filter((p) => p.id !== WORKBENCH_CHAT && p.group !== panel.group)
        .map((p) => [p.group, { dock: dockOf(boxOf(p.api), chatBox), box: boxOf(p.api) }] as const),
    );
    panel.api.close();
    for (const [group, { dock, box }] of others) {
      group.api.setSize(dock === "bottom" ? { height: box.height } : { width: box.width });
    }
  }, []);

  const close = useCallback(
    (key: string, options?: { animated?: boolean; fromAuto?: boolean }) => {
      if (!options?.fromAuto) forgetAutoCollapsed(key);
      if (overlayRef.current?.view.key === key) {
        dismissOverlay();
        return;
      }
      const api = apiRef.current;
      const panel = api?.getPanel(key);
      if (!panel || closing.current.has(key)) return;
      const single = panel.group.panels.length === 1;
      const groupEl = panel.group.element;
      if (options?.animated !== false && single && !reducedMotion() && typeof groupEl.animate === "function") {
        closing.current.add(key);
        const anim = groupEl.animate(
          [
            { opacity: 1, transform: "scale(1)" },
            { opacity: 0, transform: "scale(0.985)" },
          ],
          { duration: DUR[1], easing: EASE.in, fill: "forwards" },
        );
        void anim.finished
          .catch(() => {})
          .then(() => {
            closing.current.delete(key);
            closeDockedNow(key);
            if (groupEl.isConnected) anim.cancel();
          });
        return;
      }
      closeDockedNow(key);
    },
    [closeDockedNow, dismissOverlay, forgetAutoCollapsed],
  );

  const show = useCallback(
    (key: string, options?: { fromAuto?: boolean }): boolean => {
      if (!options?.fromAuto) forgetAutoCollapsed(key);
      const api = apiRef.current;
      const view = viewsRef.current.get(key);
      if (!api || !view) return false;
      const existing = api.getPanel(key);
      if (existing) {
        existing.api.setActive();
        return true;
      }
      const chat = api.getPanel(WORKBENCH_CHAT);
      if (!chat) return false;
      const chatBox = boxOf(chat.api);
      const containerBox = host.current?.getBoundingClientRect() ?? chatBox;
      const open = api.panels
        .filter((p) => p.id !== WORKBENCH_CHAT)
        .map((p) => ({ id: p.id, dock: dockOf(boxOf(p.api), chatBox) }));
      const plan = planOpen(open, chatBox, slots.current[key], view.dock, containerBox);
      if (plan.kind === "overlay") {
        const next: OverlayState = { view, dock: plan.dock, size: plan.size };
        overlayRef.current = next;
        setOverlay(next);
        report(next);
        return true;
      }
      const base = {
        id: key,
        component: "view",
        title: key,
        minimumWidth: VIEW_MIN.width,
        minimumHeight: VIEW_MIN.height,
      };
      if (plan.kind === "within") {
        api.addPanel({ ...base, position: { referencePanel: plan.reference, direction: "within" } });
      } else if (plan.dock === "bottom") {
        api.addPanel({ ...base, position: { direction: "below" }, initialHeight: plan.size });
      } else {
        // 另一边已经停着的视图（比如右边的预览）保住原来的宽度，新开的这一栏从对话里让出来，
        // 不然 dockview 会把邻居挤到最小宽（找茬「打开」#4）；对话本身有 CHAT_MIN 兜底
        const keep = api.panels
          .filter((p) => p.id !== WORKBENCH_CHAT)
          .map((p) => ({ panel: p, width: boxOf(p.api).width }));
        api.addPanel({
          ...base,
          position: { referencePanel: WORKBENCH_CHAT, direction: plan.dock },
          initialWidth: plan.size,
        });
        for (const k of keep) k.panel.group.api.setSize({ width: k.width });
      }
      return true;
    },
    [forgetAutoCollapsed, report],
  );

  const onResetSlot = useCallback((dock: Dock, size: number) => {
    const api = apiRef.current;
    const chat = api?.getPanel(WORKBENCH_CHAT);
    if (!api || !chat) return;
    const chatBox = boxOf(chat.api);
    for (const panel of api.panels) {
      if (panel.id !== WORKBENCH_CHAT && dockOf(boxOf(panel.api), chatBox) === dock) {
        slots.current[panel.id] = { dock, size };
      }
    }
  }, []);

  const clampHint = useSashUx({ host, apiRef, onResetSlot });

  const onReady = useCallback(
    (event: DockviewReadyEvent) => {
      const api = event.api;
      apiRef.current = api;
      let restored = false;
      const saved = initial.current.layout;
      if (saved) {
        try {
          api.fromJSON(saved as unknown as Parameters<DockviewApi["fromJSON"]>[0]);
          restored = api.getPanel(WORKBENCH_CHAT) !== undefined;
        } catch {
          restored = false;
        }
      }
      if (!restored) {
        api.clear();
        api.addPanel({
          id: WORKBENCH_CHAT,
          component: WORKBENCH_CHAT,
          title: WORKBENCH_CHAT,
          minimumWidth: CHAT_MIN.width,
          minimumHeight: CHAT_MIN.height,
        });
      }
      for (const panel of [...api.panels]) {
        if (panel.id !== WORKBENCH_CHAT && !viewsRef.current.has(panel.id)) panel.api.close();
      }
      lockChat(api);
      report();
      // 拖到对话中间不允许叠进对话组：阻止 dockview 画出「能放」的高亮假象（任务 C 第 7 条）
      api.onWillShowOverlay((ev) => {
        const chatGroup = api.getPanel(WORKBENCH_CHAT)?.group;
        if (chatGroup && ev.group === chatGroup && ev.position === "center") ev.preventDefault();
      });
      api.onDidLayoutChange(() => {
        lockChat(api);
        report();
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(flush, SAVE_MS);
      });
    },
    [flush, report],
  );

  // 工作台尺寸变化：拉窄收起放不下的停靠边并记入 autoCollapsed；拉宽后自动恢复未被手动动过的视图
  const fit = useCallback(() => {
    const api = apiRef.current;
    const chat = api?.getPanel(WORKBENCH_CHAT);
    const box = host.current?.getBoundingClientRect();
    if (!api || !chat || !box || box.width === 0) return;
    const chatBox = boxOf(chat.api);
    const docked = api.panels
      .filter((p) => p.id !== WORKBENCH_CHAT)
      .map((p) => ({ id: p.id, dock: dockOf(boxOf(p.api), chatBox) }));
    const decision = reconcileAutoCollapse(box, docked, autoCollapsed.current, (key) => {
      const view = viewsRef.current.get(key);
      return slots.current[key]?.dock ?? view?.dock;
    });
    autoCollapsed.current = decision.nextCollapsed;
    for (const id of decision.toClose) close(id, { animated: false, fromAuto: true });
    for (const id of decision.toRestore) show(id, { fromAuto: true });
  }, [close, show]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    for (const panel of [...api.panels]) {
      if (panel.id !== WORKBENCH_CHAT && !views.has(panel.id)) panel.api.close();
    }
    if (overlayRef.current && !views.has(overlayRef.current.view.key)) dismissOverlay();
  }, [views, dismissOverlay]);

  useEffect(() => {
    controls.current = {
      toggle: (key) => {
        if (overlayRef.current?.view.key === key) {
          forgetAutoCollapsed(key);
          dismissOverlay();
          return;
        }
        if (apiRef.current?.getPanel(key)) close(key);
        else void show(key);
      },
      show: (key) => void show(key),
      reset: () => {
        autoCollapsed.current = [];
        dismissOverlay();
        for (const panel of [...(apiRef.current?.panels ?? [])]) {
          if (panel.id !== WORKBENCH_CHAT) close(panel.id, { animated: false });
        }
      },
    };
    const off = registerWorkbench(session, {
      show: (key) => show(key),
      showing: (key) => overlayRef.current?.view.key === key || apiRef.current?.getPanel(key)?.api.isVisible === true,
    });
    return () => {
      controls.current = undefined;
      off();
      dropWaiting(session);
      if (saveTimer.current !== undefined) flush();
    };
  }, [controls, session, close, show, flush, dismissOverlay, forgetAutoCollapsed]);

  const closeByUser = useCallback(
    (key: string, instant?: boolean) => close(key, instant ? { animated: false } : undefined),
    [close],
  );
  /** 标题栏「+」里勾掉 / 勾上一个视图：开着就关，关着就开回它自己的位置（文件树在左、Git 在下……） */
  const pick = useCallback((key: string) => controls.current?.toggle(key), [controls]);
  const list = useMemo(() => props.views.filter((v) => !v.hidden), [props.views]);
  const scope = useMemo<WorkbenchScope>(
    () => ({ session, project, views, list, chat: props.children, close: closeByUser, pick }),
    [session, project, views, list, props.children, closeByUser, pick],
  );

  return (
    <Scope.Provider value={scope}>
      <div ref={host} data-workbench="" className="relative min-h-0 flex-1 overflow-hidden">
        <DockviewReact
          components={COMPONENTS}
          defaultTabComponent={TabRenderer}
          rightHeaderActionsComponent={GroupActionsRenderer}
          onReady={onReady}
          theme={{
            name: "deskmate",
            className: "dockview-theme-deskmate",
            gap: 1,
            dndOverlayMounting: "absolute",
            dndPanelOverlay: "group",
          }}
        />
        <WorkbenchOverlay
          session={session}
          project={project}
          overlay={overlay}
          views={list}
          onPick={pick}
          onClose={dismissOverlay}
        />
        {clampHint ? (
          <div
            role="status"
            data-workbench-clamp-hint=""
            style={{ transform: `translate(${clampHint.x}px, ${clampHint.y}px) translate(-50%, -50%)` }}
            className="pointer-events-none absolute top-0 left-0 z-30 rounded-full bg-popover px-2.5 py-1 text-caption font-medium whitespace-nowrap text-warn shadow-dialog ring-1 ring-warn/40"
          >
            {t("chat:workbench.minSize")}
          </div>
        ) : null}
      </div>
    </Scope.Provider>
  );
}
