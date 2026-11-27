/**
 * 客户端窗口的内容。舞台里的假窗口和真窗口都调用它，
 * 这样形变动画的最后一帧和真窗口的第一帧画的是同一份东西。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 stage.ts 与 client.ts 调用
function renderClient(root: HTMLElement, model: ClientModel): void {
  const { settings } = model;
  const tierCards = (
    kind: "static" | "hover",
    tiers: ClientModel["staticTiers"],
    selected: TierId,
  ) =>
    tiers
      .map(
        (t) => `
        <button type="button" class="tier${t.id === selected ? " selected" : ""}" data-kind="${kind}" data-id="${t.id}">
          <span class="tier-label">${escapeHtml(t.label)}</span>
          <span class="tier-size">${t.width} × ${t.height}</span>
          <span class="tier-note">${escapeHtml(t.note)}</span>
        </button>`,
      )
      .join("");
  const nav = [70, 52, 64, 46, 58]
    .map((w) => `<b style="width:${w}%"></b>`)
    .join("");
  const info = model.info
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");
  const percent = Math.round(settings.alpha * 100);

  root.innerHTML = `
    <div class="cv">
      <aside class="cv-side">
        <div class="cv-lights"><i></i><i></i><i></i></div>
        <nav class="cv-nav">${nav}</nav>
      </aside>
      <main class="cv-main">
        <header class="cv-top">
          <div>
            <h1>Deskmate 测试客户端</h1>
            <p class="cv-sub">在这里调灵动岛的规格，改动立刻生效</p>
          </div>
          <div class="cv-actions">
            ${iconButton("collapse", "收回灵动岛", "collapse")}
            ${iconButton("power", "退出测试", "quit")}
          </div>
        </header>
        <section class="cv-section">
          <h2>静态尺寸</h2>
          <div class="tiers">${tierCards("static", model.staticTiers, settings.restId)}</div>
        </section>
        <section class="cv-section">
          <h2>悬停尺寸</h2>
          <div class="tiers">${tierCards("hover", model.hoverTiers, settings.hoverId)}</div>
        </section>
        <section class="cv-section">
          <h2>透明度</h2>
          <div class="alpha">
            <input type="range" id="alpha" min="30" max="100" step="5" value="${percent}" aria-label="灵动岛透明度" />
            <output id="alpha-out">${percent}%</output>
          </div>
        </section>
        <ul class="cv-info">${info}</ul>
      </main>
    </div>`;
}
