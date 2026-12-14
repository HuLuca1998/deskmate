/**
 * 跟着鼠标走的高光（product.md 第 142 条「光线追踪」）：鼠标在带 `.dm-lit` 的块上时，
 * 把鼠标在块里的位置写进 `--lx` `--ly`，样式（motion.css）在那里画一小片柔光。
 * 整个页面只挂一个 pointermove，一帧最多写一次；只在有精确指针（鼠标、触控板）时装。
 */
export function installPointerLight(doc: Document = document): () => void {
  const win = doc.defaultView;
  if (!win?.matchMedia("(hover: hover) and (pointer: fine)").matches) return () => {};
  let lit: HTMLElement | null = null;
  let frame = 0;
  let last: PointerEvent | null = null;

  const off = () => {
    if (lit) delete lit.dataset.lit;
    lit = null;
  };
  const paint = () => {
    frame = 0;
    const e = last;
    if (!e) return;
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>(".dm-lit") : null;
    if (el !== lit) off();
    if (!el) return;
    const box = el.getBoundingClientRect();
    el.style.setProperty("--lx", `${Math.round(e.clientX - box.left)}px`);
    el.style.setProperty("--ly", `${Math.round(e.clientY - box.top)}px`);
    el.dataset.lit = "";
    lit = el;
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    last = e;
    if (!frame) frame = win.requestAnimationFrame(paint);
  };
  const leave = () => {
    last = null;
    off();
  };
  doc.addEventListener("pointermove", move, { passive: true });
  doc.documentElement.addEventListener("pointerleave", leave);
  return () => {
    doc.removeEventListener("pointermove", move);
    doc.documentElement.removeEventListener("pointerleave", leave);
    if (frame) win.cancelAnimationFrame(frame);
    off();
  };
}
