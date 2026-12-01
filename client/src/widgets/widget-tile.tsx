import { type CSSProperties, useEffect, useState } from "react";
import type { HomeItem } from "../panels/home/grid.ts";
import type { WidgetSpec, WidgetView } from "./registry.ts";

/**
 * 把组件交来的数据画出来。组件只按格子排版：字号、留白都按 44 的基准写在 home.css 里，
 * 用 --w、--h（占几格）来调，缩放由外层统一做。
 */

function useView(spec: WidgetSpec, item: HomeItem): WidgetView {
  const [view, setView] = useState(() => spec.view(item));
  useEffect(() => {
    // 内容变了只换文字，不重建这一块：重建会让入场动画重播，看着就是在抖
    setView(spec.view(item));
    return spec.subscribe?.(() => setView(spec.view(item)));
  }, [spec, item]);
  return view;
}

function Body({ view }: { view: WidgetView }) {
  if (view.shape === "heading") {
    return (
      <div className="w-heading">
        <h1>{view.title}</h1>
        {view.note ? <p>{view.note}</p> : null}
      </div>
    );
  }
  return (
    <div className="w-figure">
      <b>{view.value}</b>
      {view.caption ? <small>{view.caption}</small> : null}
    </div>
  );
}

interface TileProps {
  spec: WidgetSpec;
  item: HomeItem;
  /** 入场的先后顺序 */
  order: number;
}

export function WidgetTile({ spec, item, order }: TileProps) {
  const view = useView(spec, item);
  const style = {
    gridColumn: `${item.x + 1} / span ${item.w}`,
    gridRow: `${item.y + 1} / span ${item.h}`,
    "--w": item.w,
    "--h": item.h,
    "--i": order,
  } as CSSProperties;
  return (
    <section
      className={`tile shape-${view.shape}${item.h === 1 ? " short" : ""}`}
      style={style}
      aria-label={spec.name}
    >
      <Body view={view} />
      {spec.demo && item.h > 1 ? (
        <span className="tile-demo" title="演示组件，和业务无关">
          演示
        </span>
      ) : null}
    </section>
  );
}
