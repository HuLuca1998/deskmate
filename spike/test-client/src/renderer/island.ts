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

  /**
   * 面板里的模块，按用户摆好的布局来画。种类不在模块库里的跳过。
   * 客户端的首页在编辑时，每个模块左上角多一个删除，另外备一个「放在这里」的框。
   */
  function panelHtml(
    modules: Placed[],
    catalog: CatalogEntry[],
    editing: boolean,
    cols: number,
    rows: number,
  ): string {
    const html = modules
      .map((m) => {
        const entry = catalog.find((c) => c.kind === m.kind);
        if (!entry) return "";
        const del = editing
          ? `<button type="button" class="isl-del" style="${gridArea(m)}" data-del="${escapeHtml(m.id)}" title="拿掉" aria-label="拿掉 ${escapeHtml(entry.label)}">${iconByName("minus")}</button>`
          : "";
        return renderModule(entry, `style="${gridArea(m)}"`) + del;
      })
      .join("");
    // 编辑时空着的格子画成虚线框，和首页上一样：一眼看出哪里能放
    const slots: string[] = [];
    if (editing) {
      const taken = (x: number, y: number) =>
        modules.some(
          (m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h,
        );
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          if (!taken(x, y)) {
            slots.push(
              `<i class="isl-slot" style="${gridArea({ x, y, w: 1, h: 1 })}"></i>`,
            );
          }
        }
      }
    }
    return `${slots.join("")}${html}<div class="isl-drop" hidden></div>`;
  }

  /**
   * 客户端那边拖着一个组件到了岛上。x、y 是鼠标在岛窗口里的位置，
   * 组件以鼠标为中心来对格子；能放就显示一个框，松手时放进去。
   */
  function onDrag(payload: unknown): void {
    if (!layout || typeof payload !== "object" || payload === null) return;
    const { phase, kind, x, y } = payload as Record<string, unknown>;
    const drop = panel.querySelector<HTMLElement>(".isl-drop");
    if (!drop) return;
    const refuse = () => {
      drop.hidden = true;
      if (phase !== "drop") return;
      panel.classList.remove("refused");
      void panel.offsetWidth;
      panel.classList.add("refused");
    };
    if (phase === "end" || typeof x !== "number" || typeof y !== "number") {
      drop.hidden = true;
      return;
    }
    const entry = layout.catalog.find((c) => c.kind === kind);
    const rect = panel.getBoundingClientRect();
    const { cell, gap, pad, cols, rows } = layout.grid;
    const step = cell + gap;
    // 面板占多高按格数来算：下面几行空着的时候，页面里量出来的高度只到最后一个模块
    const bottom = rect.top + pad + rows * step;
    const near =
      x >= rect.left - 24 &&
      x <= rect.right + 24 &&
      y >= rect.top - 40 &&
      y <= bottom + 40;
    // 这个组件岛上不收，或者鼠标根本不在岛附近
    if (!entry || !near) {
      refuse();
      return;
    }
    const width = entry.w * step - gap;
    const height = entry.h * step - gap;
    const raw = window.spike.grid.cellAt(
      x - rect.left - pad - width / 2 + cell / 2,
      y - rect.top - pad - height / 2 + cell / 2,
    );
    const at = {
      x: Math.min(Math.max(raw.x, 0), Math.max(cols - entry.w, 0)),
      y: Math.min(Math.max(raw.y, 0), Math.max(rows - entry.h, 0)),
    };
    const valid = window.spike.grid.canPlace(
      layout.modules,
      entry,
      at.x,
      at.y,
      cols,
      rows,
    );
    if (phase === "drop") {
      if (!valid) {
        refuse();
        return;
      }
      drop.hidden = true;
      window.spike.islandDrop(entry.kind, at);
      return;
    }
    drop.hidden = false;
    drop.classList.toggle("bad", !valid);
    drop.style.cssText = gridArea({ ...at, w: entry.w, h: entry.h });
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
    const expanded = hovering || forced || layout.pinned;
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
    panel.innerHTML = panelHtml(
      layout.modules,
      layout.catalog,
      layout.editing === true,
      layout.grid.cols,
      layout.grid.rows,
    );
    islandEl.classList.toggle("editing", layout.editing === true);
    update();
    islandEl.hidden = false;
  });

  window.spike.on("island:drag", onDrag);
  // 编辑时点模块左上角的减号：从岛上拿掉
  panel.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const del = event.target.closest<HTMLElement>("[data-del]");
    if (del?.dataset.del) window.spike.islandRemove(del.dataset.del);
  });

  // 自测用：没有真鼠标，由主进程直接让岛展开
  window.spike.on("island:force-hover", (payload) => {
    forced = payload === true;
    update();
  });

  actions.innerHTML = iconButton("app", "打开客户端", "open-app");
})();
