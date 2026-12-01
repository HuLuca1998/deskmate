import type { CSSProperties } from "react";
import { type IslandLayout, restRadius } from "../../../../server/src/contract/island.ts";
import { reducedMotion } from "../../lib/reduced-motion.ts";

/** 顶上两角往外翻的内凹圆角：和屏幕上沿接起来，像是从刘海里长出来的 */
const EAR = 8;

/** 展开 --dur-4 弹出；收起 --dur-3 移动的曲线（docs/rules/08-motion.md §3） */
const OPEN = "transform var(--dur-4) var(--ease-pop)";
const CLOSE = "transform var(--dur-3) var(--ease-move)";

/**
 * 岛顶上那一条黑的（接着刘海）：收起时是岛本身，展开时横着拉到面板那么宽。
 * 分三块画：两头的帽子（带圆角和内凹的耳朵）平移，中间一段横向拉伸——
 * 只动 transform，圆角也不会被拉变形（docs/rules/08-motion.md §1）。
 */
export function IslandHead({ layout, open }: { layout: IslandLayout; open: boolean }) {
  const { rest, panel } = layout;
  const h = rest.height;
  const rb = restRadius(h);
  const shift = rest.x - panel.x;
  const middle = panel.width - rb * 2 + 2;
  // 写在行内的过渡压过 motion-reduce 类：减少动态效果时直接给 none
  const transition = reducedMotion() ? "none" : open ? OPEN : CLOSE;
  const ear = (side: "left" | "right"): CSSProperties => ({
    width: EAR,
    height: EAR,
    background: `radial-gradient(circle at ${side === "left" ? "0" : "100%"} 100%, transparent ${EAR - 0.5}px, var(--notch) ${EAR}px)`,
  });
  return (
    <>
      <div
        aria-hidden
        className="absolute top-0 flex motion-reduce:transition-none"
        style={{ left: panel.x - EAR, height: h, transform: `translateX(${open ? 0 : shift}px)`, transition }}
      >
        <i style={ear("left")} />
        <i className="h-full bg-notch" style={{ width: rb, borderBottomLeftRadius: rb }} />
      </div>
      <div
        aria-hidden
        className="absolute top-0 bg-notch motion-reduce:transition-none"
        style={{
          left: panel.x + rb - 1,
          width: middle,
          height: h,
          transform: `scaleX(${open ? 1 : (rest.width - rb * 2 + 2) / middle})`,
          transition,
        }}
      />
      <div
        aria-hidden
        className="absolute top-0 flex motion-reduce:transition-none"
        style={{
          left: panel.x + panel.width - rb,
          height: h,
          transform: `translateX(${open ? 0 : -shift}px)`,
          transition,
        }}
      >
        <i className="h-full bg-notch" style={{ width: rb, borderBottomRightRadius: rb }} />
        <i style={ear("right")} />
      </div>
    </>
  );
}
