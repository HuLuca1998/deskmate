import { useQueryClient } from "@tanstack/react-query";
import {
  type DockviewApi,
  type DockviewPanelApi,
  DockviewReact,
  type DockviewReadyEvent,
  type IDockviewPanelHeaderProps,
  type IDockviewPanelProps,
} from "dockview-react";
import { X } from "lucide-react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  WORKBENCH_CHAT,
  type WorkbenchSlot,
  type WorkbenchState,
} from "../../../../../server/src/contract/workbench.ts";
import { saveWorkbench } from "../../../api/dock.ts";
import { useT } from "../../../i18n/use-t.ts";
import { qk } from "../../../lib/query-keys.ts";
import { PluginFrame } from "../../../plugins/plugin-frame.tsx";
import { pluginIcon } from "../../../plugins/plugin-icons.ts";
import { dropWaiting, registerWorkbench } from "./bus.ts";
import { CHAT_MIN, dockOf, overflowDocks, planOpen, slotOf, VIEW_MIN } from "./slots.ts";
import { type SessionView, viewOpenKey, viewSrc } from "./views.ts";

/**
 * 会话工作台（docs/adr-023-会话工作台.md）：对话面板里面自己的一个 dockview。
 * 对话在中间，锁住、不画页签；会话插件的视图停靠在左、右、下，能关、能拖到别的边、能叠成页签。
 * 关掉一个视图时记下它在对话的哪一边、多大，重开回原处。版面按对话存在宿主。
 * 这里只管摆；视图里画什么是插件页面自己的事。
 */

const SAVE_MS = 400;

interface WorkbenchScope {
  session: string;
  project: string;
  views: ReadonlyMap<string, SessionView>;
  chat: ReactNode;
  close(key: string): void;
}
const Scope = createContext<WorkbenchScope | null>(null);

/** dockview 用 portal 把面板画在同一棵 React 树里：对话的内容经上下文递进来 */
function ChatSlot(_props: IDockviewPanelProps) {
  return <div className="flex h-full min-h-0 flex-col">{useContext(Scope)?.chat}</div>;
}

function ViewPane({ api }: IDockviewPanelProps) {
  const scope = useContext(Scope);
  const { t } = useT();
  const view = scope?.views.get(api.id);
  if (!scope || !view) return <div className="h-full bg-background" />;
  return (
    <div className="h-full bg-background" data-workbench-view={api.id}>
      <PluginFrame
        plugin={view.plugin}
        src={viewSrc(view, scope.session, scope.project)}
        openKey={viewOpenKey(scope.session, api.id)}
        title={t(view.titleKey)}
        className="size-full"
      />
    </div>
  );
}

function ViewTab({ api }: IDockviewPanelHeaderProps) {
  const scope = useContext(Scope);
  const { t } = useT();
  const view = scope?.views.get(api.id);
  const Icon = pluginIcon(view?.icon ?? "");
  const title = view ? t(view.titleKey) : api.id;
  return (
    <div className="flex h-full items-center gap-1.5 pr-1 pl-2.5 text-xs font-medium whitespace-nowrap">
      <Icon className="size-3.5 shrink-0 opacity-80" aria-hidden />
      <span>{title}</span>
      <Button
        variant="ghost"
        size="icon-xs"
        className="opacity-40 hover:opacity-100 focus-visible:opacity-100"
        title={t("common:close")}
        aria-label={t("shell:closePanel", { name: title })}
        // 按下时别让 dockview 当成开始拖页签
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          scope?.close(api.id);
        }}
      >
        <X />
      </Button>
    </div>
  );
}

const COMPONENTS = { chat: ChatSlot, view: ViewPane };

const boxOf = (api: DockviewPanelApi) => api.group.element.getBoundingClientRect();

/** 对话那一组：别的页签叠不进来、不画标签栏（它上面已经有对话面板自己的顶栏） */
function lockChat(api: DockviewApi): void {
  const group = api.getPanel(WORKBENCH_CHAT)?.group;
  if (!group) return;
  group.locked = true;
  group.header.hidden = true;
}

export interface WorkbenchControls {
  /** 开着就关（记住位置），关着就开回原处 */
  toggle(key: string): void;
  /** 回到只有对话：关掉所有视图，位置记忆留着 */
  reset(): void;
}

interface WorkbenchProps {
  session: string;
  project: string;
  views: readonly SessionView[];
  /** 存着的版面；只在挂上时读一次 */
  initial: WorkbenchState;
  controls: { current: WorkbenchControls | undefined };
  /** 开着哪些视图变了（顶栏的开关要亮灭） */
  onOpenChange(open: ReadonlySet<string>): void;
  children: ReactNode;
}

export function Workbench(props: WorkbenchProps) {
  const { session, project, controls } = props;
  const { t } = useT();
  const queryClient = useQueryClient();
  const apiRef = useRef<DockviewApi | undefined>(undefined);
  const slots = useRef<Record<string, WorkbenchSlot>>({ ...props.initial.slots });
  const initial = useRef(props.initial);
  const views = useMemo(() => new Map(props.views.map((v) => [v.key, v])), [props.views]);
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const onOpenChange = useRef(props.onOpenChange);
  onOpenChange.current = props.onOpenChange;
  const noRoom = useRef(t);
  noRoom.current = t;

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
    // 这个对话面板被切到后面再切回来时重新挂：从缓存里拿到的就是刚才的样子
    queryClient.setQueryData(qk.workbench(session), state);
    void saveWorkbench(session, state).catch(() => {});
  }, [queryClient, session, snapshot]);

  const report = useCallback(() => {
    const api = apiRef.current;
    if (api) onOpenChange.current(new Set(api.panels.map((p) => p.id).filter((id) => id !== WORKBENCH_CHAT)));
  }, []);

  const close = useCallback((key: string) => {
    const api = apiRef.current;
    const panel = api?.getPanel(key);
    const chat = api?.getPanel(WORKBENCH_CHAT);
    if (!panel) return;
    if (!chat) return panel.api.close();
    const chatBox = boxOf(chat.api);
    slots.current[key] = slotOf(boxOf(panel.api), chatBox);
    // 关掉后空出来的地方全还给对话：dockview 默认按比例分给邻居，别的视图会跟着变大，
    // 对话拿不回全部，再开时就让不出地方了。所以先记下别的视图那几组多大，关完照原样设回去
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

  const show = useCallback((key: string): boolean => {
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
    const open = api.panels
      .filter((p) => p.id !== WORKBENCH_CHAT)
      .map((p) => ({ id: p.id, dock: dockOf(boxOf(p.api), chatBox) }));
    const plan = planOpen(open, chatBox, slots.current[key], view.dock);
    if (plan.kind === "noRoom") {
      toast(noRoom.current("chat:workbench.noRoom"));
      return false;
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
      // 下面那一条横贯整个工作台，左右两边的视图只到它上沿
      api.addPanel({ ...base, position: { direction: "below" }, initialHeight: plan.size });
    } else {
      api.addPanel({
        ...base,
        position: { referencePanel: WORKBENCH_CHAT, direction: plan.dock },
        initialWidth: plan.size,
      });
    }
    return true;
  }, []);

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
          // 存下来的版面 dockview 读不了：从只有对话开始，记过的位置还在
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
      // 插件关了、卸了：它的视图从版面里收掉
      for (const panel of [...api.panels]) {
        if (panel.id !== WORKBENCH_CHAT && !viewsRef.current.has(panel.id)) panel.api.close();
      }
      lockChat(api);
      report();
      api.onDidLayoutChange(() => {
        lockChat(api);
        report();
        clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(flush, SAVE_MS);
      });
    },
    [flush, report],
  );

  // 工作台变小了（窗口拉窄、小屏上恢复出大屏时存的版面）：放不下的那几边收起来，位置照常记着
  const host = useRef<HTMLDivElement>(null);
  const fit = useCallback(() => {
    const api = apiRef.current;
    const chat = api?.getPanel(WORKBENCH_CHAT);
    const box = host.current?.getBoundingClientRect();
    if (!api || !chat || !box || box.width === 0) return;
    const chatBox = boxOf(chat.api);
    const docked = api.panels
      .filter((p) => p.id !== WORKBENCH_CHAT)
      .map((p) => ({ id: p.id, dock: dockOf(boxOf(p.api), chatBox) }));
    const over = overflowDocks(box, new Set(docked.map((v) => v.dock)));
    for (const view of docked) if (over.includes(view.dock)) close(view.id);
  }, [close]);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  // 插件列表变了：已经没有的视图收掉
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    for (const panel of [...api.panels]) {
      if (panel.id !== WORKBENCH_CHAT && !views.has(panel.id)) panel.api.close();
    }
  }, [views]);

  useEffect(() => {
    controls.current = {
      toggle: (key) => (apiRef.current?.getPanel(key) ? close(key) : void show(key)),
      reset: () => {
        for (const panel of [...(apiRef.current?.panels ?? [])]) if (panel.id !== WORKBENCH_CHAT) close(panel.id);
      },
    };
    const off = registerWorkbench(session, {
      show,
      showing: (key) => apiRef.current?.getPanel(key)?.api.isVisible === true,
    });
    return () => {
      controls.current = undefined;
      off();
      dropWaiting(session);
      // 还有没落盘的改动：摘掉之前存掉
      if (saveTimer.current !== undefined) flush();
    };
  }, [controls, session, close, show, flush]);

  const scope = useMemo<WorkbenchScope>(
    () => ({ session, project, views, chat: props.children, close }),
    [session, project, views, props.children, close],
  );
  return (
    <Scope.Provider value={scope}>
      <div ref={host} data-workbench="" className="min-h-0 flex-1">
        <DockviewReact
          components={COMPONENTS}
          defaultTabComponent={ViewTab}
          onReady={onReady}
          theme={{
            name: "deskmate",
            className: "dockview-theme-deskmate",
            gap: 1,
            dndOverlayMounting: "absolute",
            dndPanelOverlay: "group",
          }}
        />
      </div>
    </Scope.Provider>
  );
}
