(() => {
  /**
   * 跨窗口拖组件时跟着鼠标的影子。这一层盖满整屏、透明、永远点击穿透（由主进程保证），
   * 这里只负责把影子画在鼠标的位置：只动 transform 和 opacity。
   */
  const layer = document.getElementById("ghost-layer") as HTMLDivElement;
  let ghost: HTMLElement | undefined;
  let shown = "";

  function make(kind: string): HTMLElement | undefined {
    const widget = HOME_WIDGETS.find((w) => w.kind === kind);
    if (!widget) return undefined;
    const el = document.createElement("div");
    el.className = "home-ghost far";
    el.style.gridTemplateColumns = `repeat(${widget.w}, 44px)`;
    el.style.width = `${widget.w * 52 - 8}px`;
    el.style.height = `${widget.h * 52 - 8}px`;
    el.innerHTML = widgetHtml(kind);
    layer.replaceChildren(el);
    // 落下来的那一下：从小到大弹出来
    el.animate(
      [
        { opacity: 0, scale: "0.7" },
        { opacity: 1, scale: "1" },
      ],
      { duration: 180, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.1)" },
    );
    return el;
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
      if (!ghost || shown !== p.kind) {
        // 换主题之后影子也要跟着：每次新拖的时候按当前主题上色
        const { resolveTheme, themeVars } = window.spike.themes;
        const theme = resolveTheme(
          String(p.theme ?? ""),
          p.custom as Parameters<typeof resolveTheme>[1],
        );
        for (const [name, value] of Object.entries(themeVars(theme))) {
          if (name !== "--h-bg") layer.style.setProperty(name, value);
        }
        ghost = make(p.kind);
        shown = p.kind;
      }
      if (!ghost) return;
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
