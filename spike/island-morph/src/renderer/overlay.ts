(() => {
  /**
   * 形变只动 transform 和 opacity，这两样由显卡合成，不触发重排重画。
   * 第一版逐帧改 left/top/width/height，实测开窗时会卡出 100ms 以上的长帧。
   */
  const OPEN_MS = 520;
  const CLOSE_MS = 360;
  const OPEN_EASING = "cubic-bezier(0.3, 1.35, 0.5, 1)";
  const CLOSE_EASING = "cubic-bezier(0.4, 0, 0.2, 1)";
  /** 岛下方两个圆角的半径，与 style.css 里 #island 的一致 */
  const ISLAND_RADIUS = 14;

  const islandEl = document.getElementById("island") as HTMLDivElement;
  const stage = document.getElementById("stage") as HTMLDivElement;
  const blob = document.getElementById("blob") as HTMLDivElement;
  const fake = document.getElementById("fake") as HTMLDivElement;
  const quit = document.getElementById("quit") as HTMLButtonElement;

  let island: LocalRect = { x: 0, y: 0, width: 190, height: 30 };
  let busy = true;

  function isRect(value: unknown): value is LocalRect {
    if (typeof value !== "object" || value === null) return false;
    const r = value as Record<string, unknown>;
    return ["x", "y", "width", "height"].every((k) => typeof r[k] === "number");
  }

  function placeIsland(r: LocalRect): void {
    islandEl.style.left = `${r.x}px`;
    islandEl.style.top = `${r.y}px`;
    islandEl.style.width = `${r.width}px`;
    islandEl.style.height = `${r.height}px`;
  }

  /** 鼠标悬停时岛稍微长大，露出一行说明 */
  function hoverRect(): LocalRect {
    const grow = 130;
    return {
      x: island.x - grow / 2,
      y: island.y,
      width: island.width + grow,
      height: island.height + 34,
    };
  }

  /**
   * 把舞台摆到窗口的最终位置，返回「缩成岛」时的 transform。
   * 黑色底块的圆角按缩放比例反推，缩到岛的大小时正好是岛的圆角。
   */
  function prepareStage(target: LocalRect): string {
    const sx = island.width / target.width;
    const sy = island.height / target.height;
    stage.style.left = `${target.x}px`;
    stage.style.top = `${target.y}px`;
    stage.style.width = `${target.width}px`;
    stage.style.height = `${target.height}px`;
    const rx = ISLAND_RADIUS / sx;
    const ry = ISLAND_RADIUS / sy;
    blob.style.borderRadius = `var(--win-radius) var(--win-radius) ${rx}px ${rx}px / var(--win-radius) var(--win-radius) ${ry}px ${ry}px`;
    return `translate(${island.x - target.x}px, ${island.y - target.y}px) scale(${sx}, ${sy})`;
  }

  function cancelAnimations(): void {
    for (const el of [stage, blob, fake]) {
      for (const animation of el.getAnimations()) animation.cancel();
    }
  }

  function showIsland(): void {
    cancelAnimations();
    stage.hidden = true;
    islandEl.classList.remove("hover");
    placeIsland(island);
    islandEl.hidden = false;
    busy = false;
  }

  /** 动画期间逐帧记录间隔，量出有没有掉帧 */
  function measure(label: string, duration: number): void {
    const deltas: number[] = [];
    let last = performance.now();
    const end = last + duration;
    const tick = (now: number) => {
      deltas.push(now - last);
      last = now;
      if (now < end) {
        requestAnimationFrame(tick);
        return;
      }
      const sorted = [...deltas].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      window.spike.stats({
        label,
        frames: deltas.length,
        medianMs: Number(median.toFixed(1)),
        maxMs: Number((sorted.at(-1) ?? 0).toFixed(1)),
        slowFrames: deltas.filter((d) => d > median * 1.5).length,
      });
    };
    requestAnimationFrame(tick);
  }

  islandEl.addEventListener("mouseenter", () => {
    window.spike.hover(true);
    if (busy) return;
    islandEl.classList.add("hover");
    placeIsland(hoverRect());
  });
  islandEl.addEventListener("mouseleave", () => {
    window.spike.hover(false);
    if (busy) return;
    islandEl.classList.remove("hover");
    placeIsland(island);
  });
  islandEl.addEventListener("click", () => {
    if (!busy) window.spike.toggle();
  });
  quit.addEventListener("click", (event) => {
    event.stopPropagation();
    window.spike.quit();
  });

  window.spike.on("layout", (payload) => {
    const data = payload as { island?: unknown; info?: unknown };
    if (!isRect(data.island)) return;
    island = data.island;
    const info = Array.isArray(data.info) ? data.info.map(String) : [];
    renderSkeleton(fake, info);
    showIsland();
  });

  // 打开：舞台从岛的大小放大到窗口，放大完通知主进程把真窗口换上来
  window.spike.on("morph:open", (payload) => {
    if (!isRect(payload)) return;
    busy = true;
    // 岛要藏起来了，mouseleave 不会再触发，这里主动把点击穿透交还
    window.spike.hover(false);
    cancelAnimations();
    const from = prepareStage(payload);
    stage.style.transform = from;
    blob.style.opacity = "1";
    fake.style.opacity = "0";
    stage.hidden = false;
    islandEl.hidden = true;

    measure("open", OPEN_MS);
    const grow = stage.animate([{ transform: from }, { transform: "none" }], {
      duration: OPEN_MS,
      easing: OPEN_EASING,
      fill: "forwards",
    });
    fake.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 220,
      delay: 110,
      easing: "ease-out",
      fill: "forwards",
    });
    grow.finished.then(
      () => window.spike.opened(),
      () => {},
    );
  });

  // 真窗口已经显示：撤掉舞台，岛回到原位
  window.spike.on("morph:reset", () => showIsland());

  // 关闭：先在真窗口的位置垫上假窗口，等主进程藏起真窗口，再缩回岛
  window.spike.on("morph:prepare-close", (payload) => {
    if (!isRect(payload)) return;
    busy = true;
    window.spike.hover(false);
    cancelAnimations();
    const to = prepareStage(payload);
    stage.style.transform = "none";
    blob.style.opacity = "1";
    fake.style.opacity = "1";
    stage.hidden = false;
    islandEl.hidden = true;

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.spike.closeReady();
        setTimeout(() => {
          measure("close", CLOSE_MS);
          const shrink = stage.animate(
            [{ transform: "none" }, { transform: to }],
            { duration: CLOSE_MS, easing: CLOSE_EASING, fill: "forwards" },
          );
          fake.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 160,
            easing: "ease-in",
            fill: "forwards",
          });
          shrink.finished.then(
            () => {
              showIsland();
              window.spike.closed();
            },
            () => {},
          );
        }, 50);
      });
    });
  });
})();
