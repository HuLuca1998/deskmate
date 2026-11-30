(() => {
  const root = document.getElementById("app") as HTMLDivElement;
  let model: ClientModel | undefined;

  /** 鼠标按下后挪过这么多像素才算拖，不然算点击 */
  const DRAG_THRESHOLD = 4;

  interface Drag {
    /** 挪已有的模块，还是从模块库里新加一个 */
    source: { type: "move"; id: string } | { type: "add"; kind: string };
    spec: { kind: string; w: number; h: number };
    /** 被抓住的那个元素，拖的时候把它调淡 */
    origin: HTMLElement;
    /** 跟着鼠标走的影子，开始拖之后才有 */
    ghost?: HTMLElement;
    /** 鼠标抓在元素的哪个位置 */
    grabX: number;
    grabY: number;
    startX: number;
    startY: number;
    /** 现在指着网格里的哪一格；鼠标在画布外时没有 */
    target?: Cell;
    valid: boolean;
  }
  let drag: Drag | undefined;

  function isTierId(value: string | undefined): value is TierId {
    return value === "s" || value === "m" || value === "l";
  }

  /** 上一次画的是哪一页、哪个版本。变了才播入场动画，第一次不播 */
  let shown = "";

  function render(): void {
    if (!model) return;
    const key = `${model.page}:${model.settings.homeStyle}`;
    renderClient(root, model, shown !== "" && shown !== key);
    shown = key;
  }

  /** 主进程回来的才是准的：收下并重画 */
  function accept(next: ClientModel): void {
    model = next;
    if (!drag) render();
  }

  /** 把新布局交出去。先按本地算的结果画，等主进程校验完再以它的为准 */
  function commit(layout: Placed[]): void {
    if (!model) return;
    model.layout = layout;
    render();
    window.spike.applyLayout(layout).then(accept);
  }

  function flash(el: Element | null | undefined): void {
    if (!(el instanceof HTMLElement)) return;
    el.classList.remove("refused");
    void el.offsetWidth;
    el.classList.add("refused");
  }

  // ---------- 拖放 ----------

  function gridEl(): HTMLElement | null {
    return root.querySelector<HTMLElement>(".ed-grid");
  }

  function startDrag(event: PointerEvent): void {
    if (!model || event.button !== 0 || !(event.target instanceof Element)) {
      return;
    }
    // 点在删除按钮这类控件上不算拖
    if (event.target.closest("[data-action]")) return;
    const placed = event.target.closest<HTMLElement>(".ed-mod");
    const fromGallery = event.target.closest<HTMLElement>(".gal-item");
    const origin =
      placed ?? fromGallery?.querySelector<HTMLElement>(".gal-preview");
    if (!origin) return;

    let source: Drag["source"];
    let spec: Drag["spec"] | undefined;
    if (placed) {
      const id = placed.dataset.id ?? "";
      source = { type: "move", id };
      spec = model.layout.find((m) => m.id === id);
    } else {
      const kind = fromGallery?.dataset.kind ?? "";
      source = { type: "add", kind };
      spec = model.catalog.find((c) => c.kind === kind);
    }
    if (!spec) return;

    const rect = origin.getBoundingClientRect();
    drag = {
      source,
      spec: { kind: spec.kind, w: spec.w, h: spec.h },
      origin,
      grabX: event.clientX - rect.left,
      grabY: event.clientY - rect.top,
      startX: event.clientX,
      startY: event.clientY,
      valid: false,
    };
    event.preventDefault();
    window.addEventListener("pointermove", moveDrag);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", cancelDrag);
  }

  function makeGhost(d: Drag): HTMLElement {
    const rect = d.origin.getBoundingClientRect();
    const ghost = document.createElement("div");
    ghost.className = "drag-ghost";
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    const mod = d.origin.querySelector(".mod");
    if (mod) ghost.append(mod.cloneNode(true));
    document.body.append(ghost);
    d.origin.classList.add("dragging");
    return ghost;
  }

  function moveDrag(event: PointerEvent): void {
    const d = drag;
    const grid = gridEl();
    if (!d || !model || !grid) return;
    if (!d.ghost) {
      const far =
        Math.hypot(event.clientX - d.startX, event.clientY - d.startY) >=
        DRAG_THRESHOLD;
      if (!far) return;
      d.ghost = makeGhost(d);
    }
    const left = event.clientX - d.grabX;
    const top = event.clientY - d.grabY;
    d.ghost.style.left = `${left}px`;
    d.ghost.style.top = `${top}px`;

    const { cols, rows } = model.settings;
    const canvas = grid.parentElement?.getBoundingClientRect();
    const inside =
      canvas !== undefined &&
      event.clientX >= canvas.left &&
      event.clientX <= canvas.right &&
      event.clientY >= canvas.top &&
      event.clientY <= canvas.bottom;
    const drop = grid.querySelector<HTMLElement>(".ed-drop");

    if (!inside) {
      d.target = undefined;
      d.valid = false;
      if (drop) drop.hidden = true;
      // 把已有的模块拖出画布就是删除
      d.ghost.classList.toggle("removing", d.source.type === "move");
      return;
    }
    d.ghost.classList.remove("removing");

    // 以影子左上角那一格的中心来对格子，再收进网格里，靠近边缘时自动贴边
    const gridRect = grid.getBoundingClientRect();
    const half = model.grid.cell / 2;
    const raw = window.spike.grid.cellAt(
      left - gridRect.left + half,
      top - gridRect.top + half,
    );
    const cell = {
      x: Math.min(Math.max(raw.x, 0), Math.max(cols - d.spec.w, 0)),
      y: Math.min(Math.max(raw.y, 0), Math.max(rows - d.spec.h, 0)),
    };
    d.target = cell;
    d.valid = window.spike.grid.canPlace(
      model.layout,
      d.spec,
      cell.x,
      cell.y,
      cols,
      rows,
      d.source.type === "move" ? d.source.id : undefined,
    );
    if (drop) {
      drop.hidden = false;
      drop.classList.toggle("bad", !d.valid);
      drop.style.cssText = gridArea({ ...cell, w: d.spec.w, h: d.spec.h });
    }
  }

  function cleanupDrag(): Drag | undefined {
    const d = drag;
    drag = undefined;
    window.removeEventListener("pointermove", moveDrag);
    window.removeEventListener("pointerup", endDrag);
    window.removeEventListener("pointercancel", cancelDrag);
    d?.ghost?.remove();
    d?.origin.classList.remove("dragging");
    const drop = root.querySelector<HTMLElement>(".ed-drop");
    if (drop) drop.hidden = true;
    return d;
  }

  function cancelDrag(): void {
    cleanupDrag();
  }

  function endDrag(): void {
    const d = cleanupDrag();
    if (!d || !model) return;
    const { cols, rows } = model.settings;
    const ops = window.spike.grid;

    // 没挪动：算点击。点模块库里的模块就放到第一个空位
    if (!d.ghost) {
      if (d.source.type !== "add") return;
      const next = ops.addModule(model.layout, d.spec, cols, rows);
      if (next) commit(next);
      else flash(d.origin);
      return;
    }
    if (!d.target) {
      // 拖出了画布：已有的模块删掉，新模块作罢
      if (d.source.type === "move") {
        commit(ops.removeModule(model.layout, d.source.id));
      }
      return;
    }
    if (!d.valid) {
      flash(root.querySelector(".ed-canvas"));
      return;
    }
    const next =
      d.source.type === "move"
        ? ops.moveModule(
            model.layout,
            d.source.id,
            d.target.x,
            d.target.y,
            cols,
            rows,
          )
        : ops.addModule(model.layout, d.spec, cols, rows, d.target);
    if (next) commit(next);
  }

  root.addEventListener("pointerdown", startDrag);

  // ---------- 点击 ----------

  // 整个窗口只挂一次监听，重画内容后不用重新绑定
  root.addEventListener("click", (event) => {
    if (!model || !(event.target instanceof Element)) return;

    const nav = event.target.closest<HTMLElement>(".nav-item");
    if (nav) {
      const page = nav.dataset.page;
      if (page !== "home" && page !== "layout" && page !== "look") return;
      if (page === model.page) return;
      model.page = page;
      window.spike.setPage(page);
      render();
      return;
    }
    const pick = event.target.closest<HTMLElement>("[data-style-pick]");
    if (pick) {
      const id = pick.dataset.stylePick;
      if (id !== "glass" && id !== "dark" && id !== "split") return;
      if (id === model.settings.homeStyle) return;
      model.settings.homeStyle = id;
      render();
      // 不等主进程回话再重画一遍，那样会把正在播的入场动画打断
      window.spike.setSettings({ homeStyle: id });
      return;
    }
    // 首页上的开关：只在页面上亮灭，占位用，不接任何功能
    const toggle = event.target.closest<HTMLElement>(".t-toggle");
    if (toggle) {
      const on = toggle.classList.toggle("on");
      toggle.setAttribute("aria-pressed", String(on));
      return;
    }
    const swatch = event.target.closest<HTMLElement>("button.swatch");
    if (swatch) {
      const color = swatch.dataset.background || null;
      model.settings.background = color;
      render();
      window.spike.setSettings({ background: color }).then(accept);
      return;
    }
    const material = event.target.closest<HTMLElement>(".material");
    if (material) {
      const id = material.dataset.material;
      if (id !== "web" && id !== "regular" && id !== "clear" && id !== "blur") {
        return;
      }
      model.settings.material = id;
      render();
      window.spike.setSettings({ material: id }).then(accept);
      return;
    }
    const tier = event.target.closest<HTMLElement>(".tier");
    if (tier) {
      const { id } = tier.dataset;
      if (!isTierId(id)) return;
      model.settings.restId = id;
      render();
      window.spike.setSettings({ restId: id }).then(accept);
      return;
    }

    const action = event.target.closest<HTMLElement>("[data-action]");
    const name = action?.dataset.action ?? "";
    if (name === "delete") {
      const id = action?.dataset.id ?? "";
      commit(window.spike.grid.removeModule(model.layout, id));
      return;
    }
    if (name === "clear") {
      commit([]);
      return;
    }
    if (name === "reset") {
      window.spike.resetLayout().then(accept);
      return;
    }
    if (name === "pin") {
      model.pinned = !model.pinned;
      window.spike.setPinned(model.pinned);
      render();
      return;
    }
    if (name.startsWith("step:")) {
      const [, axis, delta] = name.split(":");
      if (axis !== "cols" && axis !== "rows") return;
      const { grid, settings } = model;
      const [min, max] =
        axis === "cols"
          ? [grid.minCols, grid.maxCols]
          : [grid.minRows, grid.maxRows];
      const next = Math.min(max, Math.max(min, settings[axis] + Number(delta)));
      if (next === settings[axis]) return;
      // 网格变小时主进程会重排放不下的模块，所以等它回来再画
      window.spike.setSettings({ [axis]: next }).then(accept);
      return;
    }
    if (name === "collapse") window.close();
    if (name === "quit") window.spike.quit();
  });

  // 拖滑块、拖取色器时只改读数，不重画整页，免得控件丢焦点
  root.addEventListener("input", (event) => {
    if (!model || !(event.target instanceof HTMLInputElement)) return;
    if (event.target.id === "background") {
      model.settings.background = event.target.value;
      window.spike.setSettings({ background: event.target.value });
      return;
    }
    if (event.target.id !== "alpha") return;
    const percent = Number(event.target.value);
    model.settings.alpha = percent / 100;
    const out = document.getElementById("alpha-out");
    if (out) out.textContent = `${percent}%`;
    window.spike.setSettings({ alpha: percent / 100 });
  });

  window.spike.model().then(accept);
})();
