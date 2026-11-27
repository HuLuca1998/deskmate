(() => {
  const root = document.getElementById("app") as HTMLDivElement;
  let model: ClientModel | undefined;

  function isTierId(value: string | undefined): value is TierId {
    return value === "s" || value === "m" || value === "l";
  }

  /** 面板的像素尺寸由主进程算，所以改完设置后向它要一份最新的再重画 */
  function refresh(): void {
    render();
    window.spike.model().then((m) => {
      model = m;
      render();
    });
  }

  function render(): void {
    if (!model) return;
    renderClient(root, model);
  }

  // 整个窗口只挂一次监听，重画内容后不用重新绑定
  root.addEventListener("click", (event) => {
    if (!model || !(event.target instanceof Element)) return;
    const swatch = event.target.closest<HTMLElement>("button.swatch");
    if (swatch) {
      const color = swatch.dataset.background || null;
      model.settings.background = color;
      window.spike.setSettings({ background: color });
      render();
      return;
    }
    const material = event.target.closest<HTMLElement>(".material");
    if (material) {
      const id = material.dataset.material;
      if (id !== "web" && id !== "regular" && id !== "clear" && id !== "blur") {
        return;
      }
      model.settings.material = id;
      window.spike.setSettings({ material: id });
      render();
      return;
    }
    const tier = event.target.closest<HTMLElement>(".tier");
    if (tier) {
      const { id } = tier.dataset;
      if (!isTierId(id)) return;
      model.settings.restId = id;
      window.spike.setSettings({ restId: id });
      refresh();
      return;
    }
    const action = event.target.closest<HTMLElement>("[data-action]");
    const name = action?.dataset.action ?? "";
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
      settings[axis] = next;
      window.spike.setSettings({ [axis]: next });
      refresh();
      return;
    }
    if (action?.dataset.action === "collapse") window.close();
    if (action?.dataset.action === "quit") window.spike.quit();
  });

  // 拖滑块时只改读数，不重画整页，免得滑块丢焦点
  root.addEventListener("input", (event) => {
    if (!model || !(event.target instanceof HTMLInputElement)) return;
    if (event.target.id === "background") {
      // 拖取色器时不重画整页，免得取色器被关掉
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

  window.spike.model().then((m) => {
    model = m;
    render();
  });
})();
