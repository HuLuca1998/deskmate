import { useQuery } from "@tanstack/react-query";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WorkbenchState } from "../../../../../server/src/contract/workbench.ts";
import { getWorkbench } from "../../../api/dock.ts";
import { usePlugins } from "../../../hooks/use-plugins.ts";
import { qk } from "../../../lib/query-keys.ts";
import { type SessionView, sessionViews } from "./views.ts";
import type { WorkbenchControls } from "./workbench.tsx";
import { INLINE_MAX, INLINE_MIN_WIDTH } from "./workbench-bar.tsx";

const NONE: ReadonlySet<string> = new Set();

/**
 * 对话面板用工作台要的东西（docs/adr-023-会话工作台.md）：能开哪些视图、存着的版面、开关的动作、
 * 顶栏上直接排几个。没有会话插件时 views 是空的，对话面板照原样画，不挂工作台。
 */
export interface WorkbenchModel {
  /** 插件列表和存着的版面都到了；之前别画对话的正文，免得画了又挪进工作台重挂一次 */
  ready: boolean;
  views: readonly SessionView[];
  initial: WorkbenchState | undefined;
  open: ReadonlySet<string>;
  setOpen(open: ReadonlySet<string>): void;
  controls: { current: WorkbenchControls | undefined };
  /** 顶栏上直接排几个 */
  inline: number;
  toggle(key: string): void;
  reset(): void;
  /** ⌘1…⌘9：按顺序开关 */
  onKeyDown(event: { metaKey: boolean; ctrlKey: boolean; altKey: boolean; key: string; preventDefault(): void }): void;
}

export function useWorkbench(session: string, root: RefObject<HTMLElement | null>): WorkbenchModel {
  const { plugins, loaded } = usePlugins();
  const views = useMemo(() => sessionViews(plugins), [plugins]);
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

  // 面板有多宽决定顶栏上排几个：只在跨过门槛时重画
  const [wide, setWide] = useState(true);
  useEffect(() => {
    const el = root.current;
    if (!el || !has) return;
    const ro = new ResizeObserver(([entry]) => setWide((entry?.contentRect.width ?? 0) >= INLINE_MIN_WIDTH));
    ro.observe(el);
    return () => ro.disconnect();
  }, [root, has]);

  const onKeyDown = useCallback<WorkbenchModel["onKeyDown"]>(
    (event) => {
      if (!event.metaKey || event.ctrlKey || event.altKey || !/^[1-9]$/.test(event.key)) return;
      const view = views[Number(event.key) - 1];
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
    inline: wide ? Math.min(INLINE_MAX, views.length) : 0,
    toggle,
    reset,
    onKeyDown,
  };
}
