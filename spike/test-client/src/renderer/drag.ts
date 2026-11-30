(() => {
  /**
   * 跨窗口拖组件时跟着鼠标的影子。这一层盖满整屏、透明、永远点击穿透（由主进程保证），
   * 这里只负责把影子画在鼠标的位置：严格只动 transform 和 opacity（不碰 filter/layout）。
   */
  const layer = document.getElementById("ghost-layer") as HTMLDivElement;
  const reducedMotion = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let ghost: HTMLElement | undefined;
  /** 影子现在画的是什么：哪个组件、是首页的样子还是岛上的样子 */
  let shown = "";
  let currentScale = 1;
  let lastX: number | undefined;
  let tilt = 0;
  let tiltReset: number | undefined;

  /** 影子的壳：里面的内容可以换，壳一直在，位置和大小的变化就能连着动 */
  function shell(): HTMLElement {
    const el = document.createElement("div");
    el.className = "home-ghost far";
    layer.replaceChildren(el);
    if (!reducedMotion()) {
      el.animate(
        [
          { opacity: 0, scale: "0.9" },
          { opacity: 1, scale: "1" },
        ],
        { duration: 150, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.06)" },
      );
    }
    return el;
  }

  /** 首页的样子 */
  function asHome(el: HTMLElement, kind: string): void {
    const widget = HOME_WIDGETS.find((w) => w.kind === kind);
    if (!widget) return;
    el.style.gridTemplateColumns = `repeat(${widget.w}, 44px)`;
    el.style.width = `${widget.w * 52 - 8}px`;
    el.style.height = `${widget.h * 52 - 8}px`;
    el.innerHTML = widgetHtml(kind);
  }

  /** 岛上的样子：岛上同一个组件是更小的一种模块 */
  function asIsland(el: HTMLElement, entry: CatalogEntry): void {
    el.style.gridTemplateColumns = `repeat(${entry.w}, 44px)`;
    el.style.width = `${entry.w * 52 - 8}px`;
    el.style.height = `${entry.h * 52 - 8}px`;
    el.innerHTML = renderModule(
      entry,
      `style="${gridArea({ x: 0, y: 0, w: entry.w, h: entry.h })}"`,
    );
  }

  /** 在首页卡片和灵动岛小模块之间切换形态时，按宽高比做一段液态收缩/舒展 FLIP */
  function morphShape(
    el: HTMLElement,
    prevW: number,
    prevH: number,
    nextW: number,
    nextH: number,
  ): void {
    if (
      reducedMotion() ||
      prevW <= 0 ||
      prevH <= 0 ||
      nextW <= 0 ||
      nextH <= 0
    ) {
      return;
    }
    const rx = Math.min(2.2, Math.max(0.45, prevW / nextW));
    const ry = Math.min(2.2, Math.max(0.45, prevH / nextH));
    const child = el.firstElementChild as HTMLElement | null;
    child?.animate(
      [
        {
          opacity: 0.72,
          transform: `scale(${rx.toFixed(3)}, ${ry.toFixed(3)})`,
        },
        { opacity: 1, transform: "none" },
      ],
      { duration: 220, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.06)" },
    );
  }

  function positionGhost(el: HTMLElement, cx: number, cy: number): void {
    const x = cx - el.offsetWidth / 2;
    const y = cy - el.offsetHeight / 2;
    const deg = reducedMotion() ? 0 : tilt;
    el.style.transform =
      Math.abs(deg) > 0.05
        ? `translate(${x}px, ${y}px) rotate(${deg.toFixed(2)}deg)`
        : `translate(${x}px, ${y}px)`;
  }

  window.spike.on("drag:ghost", (payload) => {
    if (typeof payload !== "object" || payload === null) return;
    const p = payload as Record<string, unknown>;
    if (typeof p.kind !== "string") return;
    if (
      p.phase === "move" &&
      typeof p.x === "number" &&
      typeof p.y === "number"
    ) {
      if (!ghost) {
        // 每次新拖的时候按当前主题上色
        const { resolveTheme, themeVars } = window.spike.themes;
        const theme = resolveTheme(
          String(p.theme ?? ""),
          p.custom as Parameters<typeof resolveTheme>[1],
        );
        for (const [name, value] of Object.entries(themeVars(theme))) {
          if (name !== "--h-bg") layer.style.setProperty(name, value);
        }
        ghost = shell();
        shown = "";
        currentScale = 1;
        lastX = undefined;
        tilt = 0;
      }
      const island =
        p.over === "island" ? (p.island as CatalogEntry | null) : null;
      // 到了岛上、岛又收这个组件：换成岛上的样子。别的时候都是首页的样子
      const look = `${p.kind}:${island ? "island" : "home"}`;
      if (look !== shown) {
        const prevW = ghost.offsetWidth;
        const prevH = ghost.offsetHeight;
        if (island) asIsland(ghost, island);
        else asHome(ghost, p.kind);
        if (shown !== "") {
          morphShape(
            ghost,
            prevW,
            prevH,
            ghost.offsetWidth,
            ghost.offsetHeight,
          );
        }
        shown = look;
      }
      // 在首页上是首页当时的倍数（略大一点，像被拿起来）；岛上和别处是原始大小
      currentScale =
        p.over === "home" && typeof p.scale === "number" ? p.scale * 1.04 : 1;
      ghost.style.scale = String(currentScale);
      // 到了岛上但岛不收：调淡，表示放不了
      ghost.classList.toggle("removing", p.over === "island" && !island);
      // 根据水平拖动速度叠加极克制的惯性微倾（±2.5°），停手 90ms 后阻尼回正
      if (lastX !== undefined) {
        const dx = p.x - lastX;
        const target = Math.max(-2.5, Math.min(2.5, dx * 0.16));
        tilt = tilt * 0.6 + target * 0.4;
      }
      lastX = p.x;
      const px = p.x;
      const py = p.y;
      positionGhost(ghost, px, py);
      window.clearTimeout(tiltReset);
      tiltReset = window.setTimeout(() => {
        if (!ghost) return;
        tilt = 0;
        positionGhost(ghost, px, py);
      }, 90);
      return;
    }
    // 松手或取消：从当前实际 scale 柔滑收起（修掉原先写死 1→0.9 导致的弹跳）
    window.clearTimeout(tiltReset);
    const leaving = ghost;
    const fromScale = currentScale;
    ghost = undefined;
    shown = "";
    lastX = undefined;
    tilt = 0;
    if (!leaving) return;
    if (reducedMotion()) {
      leaving.remove();
      return;
    }
    leaving
      .animate(
        [
          { opacity: 1, scale: String(fromScale) },
          { opacity: 0, scale: String(Number((fromScale * 0.88).toFixed(3))) },
        ],
        {
          duration: 140,
          easing: "ease-in",
        },
      )
      .finished.then(
        () => leaving.remove(),
        () => leaving.remove(),
      );
  });
})();
