(() => {
  const root = document.getElementById("app") as HTMLDivElement;
  let model: ClientModel | undefined;

  function isTierId(value: string | undefined): value is TierId {
    return value === "s" || value === "m" || value === "l";
  }

  function render(): void {
    if (!model) return;
    renderClient(root, model);
  }

  // 整个窗口只挂一次监听，重画内容后不用重新绑定
  root.addEventListener("click", (event) => {
    if (!model || !(event.target instanceof Element)) return;
    const tier = event.target.closest<HTMLElement>(".tier");
    if (tier) {
      const { kind, id } = tier.dataset;
      if (!isTierId(id)) return;
      if (kind === "static") model.settings.restId = id;
      else if (kind === "hover") model.settings.hoverId = id;
      else return;
      window.spike.setSettings(
        kind === "static" ? { restId: id } : { hoverId: id },
      );
      render();
      return;
    }
    const action = event.target.closest<HTMLElement>("[data-action]");
    if (action?.dataset.action === "collapse") window.close();
    if (action?.dataset.action === "quit") window.spike.quit();
  });

  // 拖滑块时只改读数，不重画整页，免得滑块丢焦点
  root.addEventListener("input", (event) => {
    if (!model || !(event.target instanceof HTMLInputElement)) return;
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
