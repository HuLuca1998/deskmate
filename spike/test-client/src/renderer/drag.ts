(() => {
  /**
   * 跨窗口拖组件时跟着鼠标的影子。这一层盖满整屏、透明、永远点击穿透（由主进程保证），
   * 这里只负责把影子画在鼠标的位置：只动 transform 和 opacity。
   */
  const layer = document.getElementById("ghost-layer") as HTMLDivElement;
  let ghost: HTMLElement | undefined;
  /** 影子现在画的是什么：哪个组件、是首页的样子还是岛上的样子 */
  let shown = "";

  /** 影子的壳：里面的内容可以换，壳一直在，位置和大小的变化就能连着动 */
  function shell(): HTMLElement {
    const el = document.createElement("div");
    el.className = "home-ghost far";
    layer.replaceChildren(el);
    // 出现的那一下：从小到大弹出来
    el.animate(
      [
        { opacity: 0, filter: "blur(4px)" },
        { opacity: 1, filter: "blur(0)" },
      ],
      { duration: 160, easing: "ease-out" },
    );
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
      }
      const island =
        p.over === "island" ? (p.island as CatalogEntry | null) : null;
      // 到了岛上、岛又收这个组件：换成岛上的样子。别的时候都是首页的样子
      const look = `${p.kind}:${island ? "island" : "home"}`;
      if (look !== shown) {
        if (island) asIsland(ghost, island);
        else asHome(ghost, p.kind);
        shown = look;
      }
      // 在首页上是首页当时的倍数（略大一点，像被拿起来）；岛上和别处是原始大小
      const scale =
        p.over === "home" && typeof p.scale === "number" ? p.scale * 1.04 : 1;
      ghost.style.scale = String(scale);
      // 到了岛上但岛不收：调淡，表示放不了
      ghost.classList.toggle("removing", p.over === "island" && !island);
      // 鼠标在影子的正中
      const x = p.x - ghost.offsetWidth / 2;
      const y = p.y - ghost.offsetHeight / 2;
      ghost.style.transform = `translate(${x}px, ${y}px)`;
      return;
    }
    // 松手或取消：影子缩一下淡出
    const leaving = ghost;
    ghost = undefined;
    shown = "";
    leaving
      ?.animate(
        [
          { opacity: 1, scale: "1" },
          { opacity: 0, scale: "0.9" },
        ],
        {
          duration: 150,
          easing: "ease-in",
        },
      )
      .finished.then(
        () => leaving.remove(),
        () => leaving.remove(),
      );
  });
})();
