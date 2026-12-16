import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WorkbenchState } from "../../../../../server/src/contract/workbench.ts";
import { getWorkbench } from "../../../api/dock.ts";
import { usePlugins } from "../../../hooks/use-plugins.ts";
import { shell } from "../../../lib/platform.ts";
import { qk } from "../../../lib/query-keys.ts";
import { matchWorkbenchShortcut } from "./shortcuts.ts";
import { LAUNCHER_VIEW, parseRemembered, reopenKeys, type SessionView, sessionViews } from "./views.ts";
import type { WorkbenchControls } from "./workbench.tsx";

const NONE: ReadonlySet<string> = new Set();
const REMEMBER_KEY = "deskmate.workbench.reopen.";

/** 本地存储可能被禁用（隐私模式等）：拿不到就当没有 */
function safeStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

/**
 * 对话面板用工作台要的东西（docs/adr-023-会话工作台.md）：能开哪些视图、存着的版面、开关的动作。
 * 宿主自己的视图（目标、任务总览、环境信息）总在，所以 views 一般不空。
 */
export interface WorkbenchModel {
  /** 插件列表和存着的版面都到了；之前别画对话的正文，免得画了又挪进工作台重挂一次 */
  ready: boolean;
  /** 列进「+」、手机页签和快捷键的视图 */
  views: readonly SessionView[];
  /** 工作台里能开的全部视图：上面那些加启动清单 */
  dockViews: readonly SessionView[];
  initial: WorkbenchState | undefined;
  open: ReadonlySet<string>;
  setOpen(open: ReadonlySet<string>): void;
  controls: { current: WorkbenchControls | undefined };
  toggle(key: string): void;
  /** 顶栏的工作台开关：开着就全收起（记住开着哪些），收着就开回上次那些（没记住就开启动清单） */
  toggleAll(): void;
  reset(): void;
  /** 快捷键开关（客户端 ⌘1…⌘9，浏览器 ⌥1…⌥9） */
  onKeyDown(event: {
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    key: string;
    code: string;
    target: EventTarget | null;
    preventDefault(): void;
  }): void;
}

/** main：是不是主对话——只有主对话列「目标」视图 */
export function useWorkbench(session: string, main = true): WorkbenchModel {
  const { plugins, loaded } = usePlugins();
  const views = useMemo(() => sessionViews(plugins, { main }), [plugins, main]);
  const dockViews = useMemo(() => [...views, LAUNCHER_VIEW], [views]);
  const has = views.length > 0;
  const { data: initial } = useQuery({
    queryKey: qk.workbench(session),
    queryFn: () => getWorkbench(session),
    enabled: has,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const [open, setOpenState] = useState(NONE);
  const setOpen = useCallback(
    (next: ReadonlySet<string>) =>
      setOpenState((old) => (old.size === next.size && [...next].every((k) => old.has(k)) ? old : next)),
    [],
  );
  const controls = useRef<WorkbenchControls | undefined>(undefined);
  const toggle = useCallback((key: string) => controls.current?.toggle(key), []);
  const reset = useCallback(() => controls.current?.reset(), []);

  // 工作台开关收起时开着的那些，再打开时开回来；按对话记在本地存储里，刷新后也还在
  const storeKey = `${REMEMBER_KEY}${session}`;
  const remembered = useRef<string[]>([]);
  useEffect(() => {
    remembered.current = parseRemembered(safeStorage()?.getItem(storeKey));
  }, [storeKey]);
  const openRef = useRef(open);
  openRef.current = open;
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const toggleAll = useCallback(() => {
    const c = controls.current;
    if (!c) return;
    if (openRef.current.size > 0) {
      remembered.current = [...openRef.current].filter((k) => k !== LAUNCHER_VIEW.key);
      safeStorage()?.setItem(storeKey, JSON.stringify(remembered.current));
      c.reset();
      return;
    }
    for (const key of reopenKeys(remembered.current, viewsRef.current)) c.show(key);
  }, [storeKey]);

  const onKeyDown = useCallback<WorkbenchModel["onKeyDown"]>(
    (event) => {
      const idx = matchWorkbenchShortcut(
        {
          metaKey: event.metaKey,
          ctrlKey: event.ctrlKey,
          altKey: event.altKey,
          shiftKey: event.shiftKey,
          key: event.key,
          code: event.code,
          editable: isEditableTarget(event.target),
        },
        shell,
      );
      if (idx === undefined) return;
      const view = views[idx];
      if (!view) return;
      event.preventDefault();
      controls.current?.toggle(view.key);
    },
    [views],
  );

  return {
    ready: loaded && (!has || initial !== undefined),
    views,
    dockViews,
    initial,
    open: has ? open : NONE,
    setOpen,
    controls,
    toggle,
    toggleAll,
    reset,
    onKeyDown,
  };
}
