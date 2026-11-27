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
    return (
      isRect(l.rest) &&
      isRect(l.hover) &&
      typeof l.alpha === "number" &&
      typeof l.grid === "object" &&
      Array.isArray(l.modules)
    );
  }

  function place(r: LocalRect): void {
    islandEl.style.left = `${r.x}px`;
    islandEl.style.top = `${r.y}px`;
    islandEl.style.width = `${r.width}px`;
    islandEl.style.height = `${r.height}px`;
  }

  /** 1×1 的按钮轮流用这几个图标；第二个画成「开着」的样子 */
  const BUTTONS = [
    { icon: "moon", label: "勿扰" },
    { icon: "spark", label: "助理", on: true },
    { icon: "bell", label: "通知" },
    { icon: "calendar", label: "日历" },
    { icon: "eye", label: "只看不动" },
    { icon: "mail", label: "邮件" },
  ] as const;

  /**
   * 占位模块的内容。每种模块占几格由主进程摆好，这里只管画。
   * 具体做哪些模块、里面放什么都还没定。
   */
  function moduleHtml(m: Placement, buttonIndex: number): string {
    const at = `grid-column:${m.x + 1} / span ${m.w};grid-row:${m.y + 1} / span ${m.h}`;
    if (m.kind === "button") {
      const b = BUTTONS[buttonIndex % BUTTONS.length] ?? BUTTONS[0];
      const on = "on" in b && b.on ? " on" : "";
      return `<button type="button" class="mod mod-button${on}" style="${at}" title="${b.label}" aria-label="${b.label}">${icon(b.icon)}</button>`;
    }
    if (m.kind === "empty") {
      return `<div class="mod mod-empty" style="${at}"></div>`;
    }
    if (m.kind === "pr") {
      return `<div class="mod mod-pill" style="${at}" title="等我审的 PR">${icon("pr")}<b>2</b></div>`;
    }
    if (m.kind === "mail") {
      return `<div class="mod mod-pill" style="${at}" title="未读邮件">${icon("mail")}<b>5</b></div>`;
    }
    if (m.kind === "status") {
      return `<div class="mod mod-status" style="${at}">
        <span class="pulse"></span>
        <span class="status-text">agent 正在改登录页文案</span>
        <span class="bar"><i></i></span>
      </div>`;
    }
    return `<div class="mod mod-card" style="${at}">
      <div class="card-title">回复供应商邮件的草稿</div>
      <div class="card-meta">助理 · 等你点头 · 占位内容</div>
      <div class="card-actions">
        ${iconButton("check", "同意", "noop")}
        ${iconButton("eye", "看全文", "noop")}
        ${iconButton("close", "不同意", "noop")}
      </div>
    </div>`;
  }

  function panelHtml(modules: Placement[]): string {
    let buttons = 0;
    return modules
      .map((m) => moduleHtml(m, m.kind === "button" ? buttons++ : 0))
      .join("");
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
    if (layout) {
      measure(`hover-${layout.grid.cols}x${layout.grid.rows}`, 320);
    }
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
    const root = document.documentElement.style;
    root.setProperty("--alpha", String(layout.alpha));
    root.setProperty("--rest-h", `${layout.rest.height}px`);
    root.setProperty("--rest-w", `${layout.rest.width}px`);
    root.setProperty("--hover-w", `${layout.hover.width}px`);
    root.setProperty("--cell", `${layout.grid.cell}px`);
    root.setProperty("--gap", `${layout.grid.gap}px`);
    root.setProperty("--pad", `${layout.grid.pad}px`);
    root.setProperty("--cols", String(layout.grid.cols));
    islandEl.classList.toggle("glass", layout.glass);
    islandEl.classList.toggle("light-bg", layout.lightBackground);
    // 垫了原生玻璃时背景由原生层画（它要在玻璃下面），网页层就不画了
    root.setProperty(
      "--panel-bg",
      layout.glass ? "transparent" : (layout.background ?? "transparent"),
    );
    panel.innerHTML = panelHtml(layout.modules);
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
