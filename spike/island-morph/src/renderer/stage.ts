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

  const stage = document.getElementById("stage") as HTMLDivElement;
  const blob = document.getElementById("blob") as HTMLDivElement;
  const fake = document.getElementById("fake") as HTMLDivElement;

  interface Morph {
    island: LocalRect;
    target: LocalRect;
  }

  function isRect(value: unknown): value is LocalRect {
    if (typeof value !== "object" || value === null) return false;
    const r = value as Record<string, unknown>;
    return ["x", "y", "width", "height"].every((k) => typeof r[k] === "number");
  }

  function isMorph(value: unknown): value is Morph {
    if (typeof value !== "object" || value === null) return false;
    const m = value as Record<string, unknown>;
    return isRect(m.island) && isRect(m.target);
  }

  /** 画完两帧再回调：保证刚改的样子已经真的显示在屏幕上 */
  function afterPaint(fn: () => void): void {
    requestAnimationFrame(() => requestAnimationFrame(fn));
  }

  /**
   * 把舞台摆到窗口的最终位置，返回「缩成岛」时的 transform。
   * 黑色底块的圆角按缩放比例反推，缩到岛的大小时正好是岛的圆角。
   */
  function prepare({ island, target }: Morph): string {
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

  window.spike.on("stage:layout", (payload) => {
    const info = Array.isArray(payload) ? payload.map(String) : [];
    renderSkeleton(fake, info);
  });

  // 打开：底块从岛的位置放大到窗口，放大完通知主进程把真窗口换上来
  window.spike.on("stage:open", (payload) => {
    if (!isMorph(payload)) return;
    cancelAnimations();
    const from = prepare(payload);
    stage.style.transform = from;
    fake.style.opacity = "0";
    stage.hidden = false;

    afterPaint(() => {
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
        () => window.spike.stageOpened(),
        () => {},
      );
    });
  });

  // 关闭：先在真窗口的位置垫上假窗口，等主进程藏起真窗口，再缩回岛
  window.spike.on("stage:prepare-close", (payload) => {
    if (!isMorph(payload)) return;
    cancelAnimations();
    const to = prepare(payload);
    stage.style.transform = "none";
    fake.style.opacity = "1";
    stage.hidden = false;

    afterPaint(() => {
      window.spike.stageCloseReady();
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
          () => window.spike.stageClosed(),
          () => {},
        );
      }, 50);
    });
  });

  // 清空舞台并等它真的画出空画面，主进程才会把窗口藏起来
  window.spike.on("stage:clear", () => {
    cancelAnimations();
    stage.hidden = true;
    afterPaint(() => window.spike.stageCleared());
  });
})();
