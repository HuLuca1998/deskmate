import { useEffect, useRef, useState } from "react";
import type { IslandLayout } from "../../../../server/src/contract/island.ts";
import { reportHover } from "../../api/island.ts";
import { islandHit, isPainted } from "./island-hit.ts";

/** 鼠标进来多久才展开（路过菜单栏不误触）、离开多久才收起（手抖出去一下不收） */
const ENTER_MS = 60;
const LEAVE_MS = 220;

/**
 * 鼠标在不在岛上：窗口平时点击穿透，但主进程开了 forward，鼠标移动照样收得到。
 * 页面按岛现在的样子判断鼠标落在哪儿（island-hit.ts），分两件事：
 * - 接不接收点击：刘海和真画出来的常驻组件都接，报给主进程切穿透（docs/rules/05-electron.md §2）；
 * - 展不展开：收起时只有碰到黑色刘海才展开，停在常驻的歌词上不展开（product.md 第 102 条）。
 * 返回岛现在该不该展开。
 */
export function useIslandHover(layout: IslandLayout, pinnedOpen: boolean, solidPinned: boolean): boolean {
  const [hovered, setHovered] = useState(false);
  const open = pinnedOpen || hovered;
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    let inside = false;
    let wanted = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = (capture: boolean, expand: boolean) => {
      if (capture !== inside) {
        inside = capture;
        void reportHover(capture).catch(() => {});
      }
      if (expand === wanted) return;
      wanted = expand;
      clearTimeout(timer);
      timer = setTimeout(() => setHovered(expand), expand ? ENTER_MS : LEAVE_MS);
    };
    const onMove = (event: MouseEvent) => {
      // 有常驻行时，收起态的可交互区包含顶部常驻组件（product.md 第 72 条），但只算真画出来的
      const { clientX: x, clientY: y } = event;
      const spot = islandHit({
        open: openRef.current,
        layout,
        solidPinned,
        x,
        y,
        painted: () => isPainted(document.elementFromPoint(x, y)),
      });
      report(spot !== "none", spot === "island");
    };
    const onLeave = () => report(false, false);
    window.addEventListener("mousemove", onMove);
    document.documentElement.addEventListener("mouseleave", onLeave);
    return () => {
      window.removeEventListener("mousemove", onMove);
      document.documentElement.removeEventListener("mouseleave", onLeave);
      clearTimeout(timer);
      if (inside) void reportHover(false).catch(() => {});
    };
  }, [layout, solidPinned]);

  return open;
}
