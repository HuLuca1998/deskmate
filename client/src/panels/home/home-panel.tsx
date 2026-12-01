import { useLayoutEffect, useMemo, useRef } from "react";
import type { WidgetRegistry } from "../../widgets/registry.ts";
import { WidgetTile } from "../../widgets/widget-tile.tsx";
import {
  fitScale,
  HOME_GRID,
  type HomeItem,
  pageSize,
  placeItems,
} from "./grid.ts";

interface HomePanelProps {
  registry: WidgetRegistry;
  layout: readonly HomeItem[];
}

const PAGE = pageSize(HOME_GRID);

/**
 * 首页：客户端打开后的第一屏（product.md 第 34 条）。整页是一张 21×13 的方格，
 * 放在面板正中，随面板等比放大缩小（第 47 条）。缩放只改 transform，
 * 拖着改面板大小时不重排、不重画组件。
 */
export function HomePanel({ registry, layout }: HomePanelProps) {
  const paneRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const items = useMemo(
    () => placeItems(layout, registry.sizesOf, HOME_GRID),
    [layout, registry],
  );

  useLayoutEffect(() => {
    const pane = paneRef.current;
    const page = pageRef.current;
    if (!pane || !page) return;
    const fit = () => {
      const scale = fitScale(
        { width: pane.clientWidth, height: pane.clientHeight },
        PAGE,
      );
      page.style.transform = `translate(-50%, -50%) scale(${scale})`;
      page.dataset.scale = scale.toFixed(3);
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="pane pane-home" ref={paneRef}>
      <div
        className="home"
        ref={pageRef}
        style={{ width: PAGE.width, height: PAGE.height }}
      >
        <div className="home-grid">
          {items.map((item, order) => {
            const spec = registry.get(item.widget);
            return spec ? (
              <WidgetTile
                key={item.key}
                spec={spec}
                item={item}
                order={order}
              />
            ) : null;
          })}
        </div>
      </div>
    </div>
  );
}
