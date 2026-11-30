(() => {
  /**
   * 形变只动 transform 和 opacity，这两样由显卡合成，不触发重排重画。
   * 第一版逐帧改 left/top/width/height，实测开窗时会卡出 100ms 以上的长帧。
   * 打开用真实物理弹簧采样曲线（CSS linear()），关闭时贴真窗口快照无缝缩回灵动岛。
   */
  const OPEN_MS = 480;
  const CLOSE_MS = 340;
  const OPEN_EASING =
    "linear(0, 0.009, 0.035 2.1%, 0.141 4.4%, 0.723 12.9%, 0.938 16.7%, 1.017, 1.053 24.3%, 1.058 27%, 1.045 31.8%, 1.008 42.3%, 0.996 52.8%, 1.001 70%, 1)";
  const CLOSE_EASING = "cubic-bezier(0.32, 0, 0.18, 1)";
  /** 岛收起时下方两个圆角的半径，与 style.css 里的 --rest-r 一致 */
  const ISLAND_RADIUS = 12;

  const stage = document.getElementById("stage") as HTMLDivElement;
  const blob = document.getElementById("blob") as HTMLDivElement;
  const fake = document.getElementById("fake") as HTMLDivElement;
  const reducedMotion = () =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function isRect(value: unknown): value is LocalRect {
    if (typeof value !== "object" || value === null) return false;
    const r = value as Record<string, unknown>;
    return ["x", "y", "width", "height"].every((k) => typeof r[k] === "number");
  }

  function isMorph(value: unknown): value is Morph {
    if (typeof value !== "object" || value === null) return false;
    const m = value as Record<string, unknown>;
    return (
      isRect(m.island) &&
      isRect(m.target) &&
      typeof m.model === "object" &&
      m.model !== null
    );
  }

  /** 画完两帧再回调：保证刚改的样子已经真的显示在屏幕上 */
  function afterPaint(fn: () => void): void {
    requestAnimationFrame(() => requestAnimationFrame(fn));
  }

  /**
   * 把舞台摆到窗口的最终位置，返回「缩成岛」时的 transform。
   * 黑色底块的圆角按缩放比例反推，缩到岛的大小时正好是岛的圆角。
   */
  function prepare({ island, target, model, snapshot }: Morph): string {
    renderClient(
      fake,
      model,
      typeof snapshot === "string" ? snapshot : undefined,
    );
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

  // 打开：底块从岛的位置弹簧展开到窗口，同时淡入带侧栏/顶栏的同色骨架，无缝接真窗口入场
  window.spike.on("stage:open", (payload) => {
    if (!isMorph(payload)) return;
    cancelAnimations();
    const from = prepare(payload);
    if (reducedMotion()) {
      stage.style.transform = "none";
      fake.style.opacity = "1";
      stage.hidden = false;
      afterPaint(() => window.spike.stageOpened());
      return;
    }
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
        duration: 210,
        delay: 85,
        easing: "ease-out",
        fill: "forwards",
      });
      grow.finished.then(
        () => window.spike.stageOpened(),
        () => {},
      );
    });
  });

  // 关闭：先在真窗口的位置垫上真窗口快照并解码到位，再让主进程藏起真窗口、连着画面柔滑缩回岛
  window.spike.on("stage:prepare-close", (payload) => {
    if (!isMorph(payload)) return;
    cancelAnimations();
    const to = prepare(payload);
    if (reducedMotion()) {
      window.spike.stageCloseReady();
      window.spike.stageClosed();
      return;
    }
    stage.style.transform = "none";
    fake.style.opacity = "1";
    stage.hidden = false;

    const img = fake.querySelector<HTMLImageElement>("img.fake-shot");
    const ready = img ? img.decode().catch(() => {}) : Promise.resolve();
    void ready.then(() => {
      afterPaint(() => {
        window.spike.stageCloseReady();
        setTimeout(() => {
          measure("close", CLOSE_MS);
          const shrink = stage.animate(
            [{ transform: "none" }, { transform: to }],
            { duration: CLOSE_MS, easing: CLOSE_EASING, fill: "forwards" },
          );
          fake.animate([{ opacity: 1 }, { opacity: 0 }], {
            duration: 210,
            delay: 45,
            easing: "ease-in",
            fill: "forwards",
          });
          shrink.finished.then(
            () => window.spike.stageClosed(),
            () => {},
          );
        }, 36);
      });
    });
  });

  // 清空舞台并等它真的画出空画面，主进程才会把窗口藏起来
  window.spike.on("stage:clear", () => {
    cancelAnimations();
    stage.hidden = true;
    afterPaint(() => window.spike.stageCleared());
  });
})();
