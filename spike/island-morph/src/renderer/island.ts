(() => {
  const islandEl = document.getElementById("island") as HTMLDivElement;
  const quit = document.getElementById("quit") as HTMLButtonElement;

  let island: LocalRect | undefined;

  function isRect(value: unknown): value is LocalRect {
    if (typeof value !== "object" || value === null) return false;
    const r = value as Record<string, unknown>;
    return ["x", "y", "width", "height"].every((k) => typeof r[k] === "number");
  }

  function place(r: LocalRect): void {
    islandEl.style.left = `${r.x}px`;
    islandEl.style.top = `${r.y}px`;
    islandEl.style.width = `${r.width}px`;
    islandEl.style.height = `${r.height}px`;
  }

  /** 悬停时长到窗口那么大（岛窗口的尺寸就是按悬停状态定的） */
  function hoverRect(): LocalRect {
    return {
      x: 0,
      y: island?.y ?? 0,
      width: window.innerWidth,
      height: window.innerHeight - (island?.y ?? 0),
    };
  }

  islandEl.addEventListener("mouseenter", () => {
    window.spike.hover(true);
    islandEl.classList.add("hover");
    place(hoverRect());
  });
  islandEl.addEventListener("mouseleave", () => {
    window.spike.hover(false);
    islandEl.classList.remove("hover");
    if (island) place(island);
  });
  islandEl.addEventListener("click", () => window.spike.toggle());
  quit.addEventListener("click", (event) => {
    event.stopPropagation();
    window.spike.quit();
  });

  window.spike.on("island:layout", (payload) => {
    if (!isRect(payload)) return;
    island = payload;
    place(island);
    islandEl.hidden = false;
  });
})();
