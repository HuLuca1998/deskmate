import { useQuery } from "@tanstack/react-query";
import { useCallback, useMemo, useRef, useState } from "react";
import { EMPTY_WORKBENCH, type WorkbenchState } from "../../../../../server/src/contract/workbench.ts";
import { getWorkbench } from "../../../api/dock.ts";
import { usePlugins } from "../../../hooks/use-plugins.ts";
import { shell } from "../../../lib/platform.ts";
import { qk } from "../../../lib/query-keys.ts";
import { matchWorkbenchShortcut } from "./shortcuts.ts";
import { type SessionView, sessionViews } from "./views.ts";
import type { WorkbenchControls } from "./workbench.tsx";

const NONE: ReadonlySet<string> = new Set();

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
  /** 能开的视图：顶栏下拉清单和快捷键按这个顺序 */
  views: readonly SessionView[];
  initial: WorkbenchState | undefined;
  open: ReadonlySet<string>;
  setOpen(open: ReadonlySet<string>): void;
  controls: { current: WorkbenchControls | undefined };
  toggle(key: string): void;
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
  const has = views.length > 0;
  const { data, isError } = useQuery({
    queryKey: qk.workbench(session),
    queryFn: () => getWorkbench(session),
    enabled: has,
    staleTime: Number.POSITIVE_INFINITY,
  });
  // 版面只是「视图摆在哪」：取失败就按空版面画，不能因为它把对话正文和输入框一起卡成空白
  const initial = data ?? (isError ? EMPTY_WORKBENCH : undefined);
  const [open, setOpenState] = useState(NONE);
  const setOpen = useCallback(
    (next: ReadonlySet<string>) =>
      setOpenState((old) => (old.size === next.size && [...next].every((k) => old.has(k)) ? old : next)),
    [],
  );
  const controls = useRef<WorkbenchControls | undefined>(undefined);
  const toggle = useCallback((key: string) => controls.current?.toggle(key), []);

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
    initial,
    open: has ? open : NONE,
    setOpen,
    controls,
    toggle,
    onKeyDown,
  };
}
