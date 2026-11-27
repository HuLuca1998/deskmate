(() => {
  const islandEl = document.getElementById("island") as HTMLDivElement;
  const panel = document.getElementById("panel") as HTMLDivElement;
  const actions = document.getElementById("island-actions") as HTMLDivElement;

  let layout: IslandLayout | undefined;
  let hovering = false;
  let forced = false;

  function isRect(value: unknown): value is LocalRect {
    if (typeof value !== "object" || value === null) return false;
    const r = value as Record<string, unknown>;
    return ["x", "y", "width", "height"].every((k) => typeof r[k] === "number");
  }

  function isLayout(value: unknown): value is IslandLayout {
    if (typeof value !== "object" || value === null) return false;
    const l = value as Record<string, unknown>;
    return isRect(l.rest) && isRect(l.hover) && typeof l.alpha === "number";
  }

  function place(r: LocalRect): void {
    islandEl.style.left = `${r.x}px`;
    islandEl.style.top = `${r.y}px`;
    islandEl.style.width = `${r.width}px`;
    islandEl.style.height = `${r.height}px`;
  }

  /** 悬停面板里的占位内容，按档位能装下多少给多少。具体放什么还没定 */
  function panelHtml(id: TierId): string {
    const item = (title: string, meta: string, buttons: string) => `
      <div class="item">
        <div class="item-text">
          <div class="item-title">${title}</div>
          <div class="item-meta">${meta}</div>
        </div>
        <div class="item-actions">${buttons}</div>
      </div>`;
    const approve = iconButton("check", "同意", "noop");
    const view = iconButton("eye", "看全文", "noop");
    const reject = iconButton("close", "不同意", "noop");
    if (id === "s") {
      return '<div class="line">3 件事等你点头<span class="hint">占位内容</span></div>';
    }
    if (id === "m") {
      return item(
        "回复供应商邮件的草稿",
        "助理 · 等你点头 · 占位内容",
        approve + view + reject,
      );
    }
    return [
      item("回复供应商邮件的草稿", "助理 · 等你点头", approve + reject),
      item("改登录页的报错文案", "任务 · agent 有问题要问", view + reject),
      item(
        "周五的评审改到下午",
        "日历 · 等你点头 · 占位内容",
        approve + reject,
      ),
    ].join("");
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

  function update(): void {
    if (!layout) return;
    const expanded = hovering || forced;
    islandEl.classList.toggle("hover", expanded);
    place(expanded ? layout.hover : layout.rest);
  }

  islandEl.addEventListener("mouseenter", () => {
    window.spike.hover(true);
    hovering = true;
    measure(`hover-${layout?.hoverId ?? "?"}`, 320);
    update();
  });
  islandEl.addEventListener("mouseleave", () => {
    window.spike.hover(false);
    hovering = false;
    update();
  });
  // 点岛本身不打开客户端；只有右上角的图标按钮打开（用户 2026-11-27 定）
  actions.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest<HTMLElement>("[data-action]");
    if (button?.dataset.action === "open-app") window.spike.openApp();
  });

  window.spike.on("island:layout", (payload) => {
    if (!isLayout(payload)) return;
    layout = payload;
    document.documentElement.style.setProperty("--alpha", String(layout.alpha));
    document.documentElement.style.setProperty(
      "--rest-h",
      `${layout.rest.height}px`,
    );
    document.documentElement.style.setProperty(
      "--hover-w",
      `${layout.hover.width}px`,
    );
    islandEl.dataset.tier = layout.hoverId;
    panel.innerHTML = panelHtml(layout.hoverId);
    update();
    islandEl.hidden = false;
  });

  // 自测用：没有真鼠标，由主进程直接让岛展开
  window.spike.on("island:force-hover", (payload) => {
    forced = payload === true;
    update();
  });

  actions.innerHTML = iconButton("app", "打开客户端", "open-app");
})();
