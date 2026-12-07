import type { DockviewApi } from "dockview-react";
import { MENU_WIDTH, type MenuMode } from "../../../../server/src/contract/settings.ts";
import { reportFrames } from "../../api/diag.ts";
import { FrameMeter } from "../../lib/frames.ts";
import { layoutMotion } from "../../lib/layout-motion.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";
import { MENU_RAIL, menuMax, menuWidthFor } from "./menu.ts";
import { MENU_PANEL } from "./panels.ts";

/**
 * 菜单换档：逐帧改分栏的宽度。这是「只动 transform/opacity」的例外
 * （docs/rules/08-motion.md §1）：宽度是 dockview 的版面属性，没法用 transform 做。
 * 测试客户端里量过最长一帧 14.3ms；这里每次都量，FRAMES menu 那一行。
 */
const DURATION = 260;

/**
 * 窗口在变大小：把菜单的宽度暂时钉死在这一档该有的宽度上。不钉的话 dockview 会把多出来的宽度
 * 按比例分给每一栏，窗口一拉宽菜单也跟着变宽。窗口停下来之后调 applyMenuConstraints 放开。
 * 窗口的 resize 事件在 dockview 重排（ResizeObserver）之前到，所以钉在这里来得及。
 */
export function holdMenuWidth(api: DockviewApi, mode: MenuMode, savedWidth: number): void {
  const group = api.getPanel(MENU_PANEL)?.group;
  if (!group || mode === "hidden") return;
  const width = menuWidthFor(mode, savedWidth, window.innerWidth);
  group.api.setConstraints({ minimumWidth: width, maximumWidth: width });
}

/**
 * 关掉或合并走一组之后，把菜单放回这一档该有的宽度。dockview 会把腾出来的宽度按比例分给剩下的每一栏，
 * 菜单也分到一份；在 onDidRemoveGroup 里同步改回去，同一帧里完成，看不到菜单变宽再缩回。
 */
export function restoreMenuWidth(api: DockviewApi, mode: MenuMode, savedWidth: number): void {
  const panel = api.getPanel(MENU_PANEL);
  if (!panel || mode === "hidden" || !panel.group.api.isVisible) return;
  const width = menuWidthFor(mode, savedWidth, window.innerWidth);
  if (Math.round(panel.api.width) !== width) panel.api.setSize({ width });
}

/** 这一档的宽度限制：图标那一档定死；图标加文字那一档能拖，但在最小宽度和窗口 20% 之间 */
export function applyMenuConstraints(api: DockviewApi, mode: MenuMode): void {
  const group = api.getPanel(MENU_PANEL)?.group;
  if (!group || mode === "hidden") return;
  group.api.setConstraints(
    mode === "icons"
      ? { minimumWidth: MENU_RAIL, maximumWidth: MENU_RAIL }
      : {
          minimumWidth: MENU_WIDTH.min,
          maximumWidth: menuMax(window.innerWidth),
        },
  );
}

/**
 * 把菜单换到某一档。from 为 undefined 表示刚建好版面，不播动画直接到位。
 * done 在到位之后调用；播放期间调用方不该再换下一档。
 */
export function switchMenu(
  api: DockviewApi,
  from: MenuMode | undefined,
  to: MenuMode,
  savedWidth: number,
  done: () => void,
  /** 每一帧菜单定下宽度之后调，交的是这一帧的宽度 */
  onFrame?: (width: number) => void,
): void {
  const panel = api.getPanel(MENU_PANEL);
  if (!panel) {
    done();
    return;
  }
  const group = panel.group.api;
  const target = menuWidthFor(to, savedWidth, window.innerWidth);
  const finish = () => {
    if (to === "hidden") group.setVisible(false);
    else {
      panel.api.setSize({ width: target });
      applyMenuConstraints(api, to);
    }
    done();
  };
  // 动画期间放开宽度限制，到位之后再按这一档的规矩收紧
  group.setConstraints({ minimumWidth: 0, maximumWidth: 4000 });
  if (from === "hidden" || !group.isVisible) {
    group.setVisible(true);
    panel.api.setSize({ width: 1 });
  }
  if (from === undefined || reducedMotion()) {
    finish();
    return;
  }
  const action = performance.now();
  let start = action;
  const width0 = from === "hidden" ? 1 : panel.api.width;
  const width1 = to === "hidden" ? 1 : target;
  const meter = new FrameMeter(`menu-${from}-${to}`, action);
  // 插件页面先钉住宽度（菜单变窄时内容面板会变宽 width0 - width1），到位后放开（lib/layout-motion.ts）
  const grow = width0 - width1;
  layoutMotion.start(grow);
  const tick = (now: number) => {
    meter.tick(now);
    const t = Math.min((now - start) / DURATION, 1);
    // 先快后慢
    const eased = 1 - (1 - t) ** 3;
    const width = Math.round(width0 + (width1 - width0) * eased);
    panel.api.setSize({ width });
    // 旁边那组页签让开顶部栏按钮的距离，每一帧跟着菜单宽度重算。只在播完才算的话，
    // 页签先跟着滑过去、最后再一下子跳开（用户 2026-12-01：「tab 的位置变动非常抖动」）
    onFrame?.(width);
    if (t < 1) {
      requestAnimationFrame(tick);
      return;
    }
    finish();
    // 版面到位、画出这一帧之后再放开钉住的宽度：插件页面只重排这一次
    requestAnimationFrame(() => layoutMotion.end());
    reportFrames(meter.finish());
  };
  // 插件页面要变宽时，钉宽那一下它会重排一次（正在逐帧画的页面那一帧约 25～28ms，审查实测）：
  // 等这一帧画完再开始换档，让它落在动画之前。代价是动作到动画开始多等一帧（FRAMES 的 waitMs 里看得到）
  if (grow > 0 && layoutMotion.listening()) {
    requestAnimationFrame(() =>
      requestAnimationFrame((now) => {
        start = now;
        tick(now);
      }),
    );
    return;
  }
  requestAnimationFrame(tick);
}
