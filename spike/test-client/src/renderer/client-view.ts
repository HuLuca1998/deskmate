/**
 * 客户端窗口的内容。舞台里的假窗口和真窗口都调用它，
 * 这样形变动画的最后一帧和真窗口的第一帧画的是同一份东西。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 stage.ts 与 client.ts 调用
function renderClient(root: HTMLElement, model: ClientModel): void {
  const { settings } = model;
  const tierCards = model.staticTiers
    .map(
      (t) => `
        <button type="button" class="tier${t.id === settings.restId ? " selected" : ""}" data-id="${t.id}">
          <span class="tier-label">${escapeHtml(t.label)}</span>
          <span class="tier-size">${t.width} × ${t.height}</span>
          <span class="tier-note">${escapeHtml(t.note)}</span>
        </button>`,
    )
    .join("");
  const stepper = (axis: "cols" | "rows", unit: string) => `
    <div class="stepper">
      ${iconButton("minus", `少一${unit}`, `step:${axis}:-1`)}
      <span class="stepper-value">${settings[axis]}<small>${unit}</small></span>
      ${iconButton("plus", `多一${unit}`, `step:${axis}:1`)}
    </div>`;
  const { grid, panel } = model;
  const materials = [
    { id: "web", label: "半透明", note: "纯网页，没有模糊" },
    { id: "regular", label: "液态玻璃", note: "原生，控制中心同款" },
    { id: "clear", label: "通透玻璃", note: "原生，更透" },
    { id: "blur", label: "经典毛玻璃", note: "原生，老系统也有" },
  ]
    .map((m) => {
      const selected = m.id === settings.material ? " selected" : "";
      const disabled = m.id !== "web" && !model.glass.loaded ? " disabled" : "";
      return `
        <button type="button" class="tier material${selected}" data-material="${m.id}"${disabled}>
          <span class="tier-label">${m.label}</span>
          <span class="tier-note">${m.note}</span>
        </button>`;
    })
    .join("");
  const nav = [70, 52, 64, 46, 58]
    .map((w) => `<b style="width:${w}%"></b>`)
    .join("");
  const info = model.info
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");
  const percent = Math.round(settings.alpha * 100);

  const swatches = [
    { color: null, label: "透明" },
    { color: "#000000", label: "黑" },
    { color: "#2b2b2e", label: "深灰" },
    { color: "#1d3a8a", label: "深蓝" },
    { color: "#f2f2f7", label: "浅灰" },
    { color: "#ffffff", label: "白" },
  ]
    .map((sw) => {
      const selected = sw.color === settings.background ? " selected" : "";
      const style = sw.color ? ` style="background:${sw.color}"` : "";
      const none = sw.color ? "" : " none";
      return `<button type="button" class="swatch${none}${selected}" data-background="${sw.color ?? ""}" title="${sw.label}" aria-label="${sw.label}"${style}></button>`;
    })
    .join("");
  const custom = settings.background ?? "#3b82f6";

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
          <h2>收起时的尺寸</h2>
          <div class="tiers">${tierCards}</div>
        </section>
        <section class="cv-section">
          <h2>展开面板（方格）</h2>
          <div class="grid-ctl">
            ${stepper("cols", "列")}
            <span class="times">×</span>
            ${stepper("rows", "行")}
            <span class="grid-out">${panel.width} × ${panel.height} 像素</span>
          </div>
          <p class="cv-hint">1×1 是 ${grid.cell} × ${grid.cell}，正好放一个按钮；格子之间隔 ${grid.gap}。列 ${grid.minCols}～${grid.maxCols}，行 ${grid.minRows}～${grid.maxRows}。</p>
        </section>
        <section class="cv-section">
          <h2>模块的材质</h2>
          <div class="tiers four">${materials}</div>
        </section>
        <section class="cv-section">
          <h2>面板背景</h2>
          <div class="swatches">
            ${swatches}
            <label class="swatch custom" title="自选颜色" aria-label="自选颜色">
              <input type="color" id="background" value="${custom}" />
            </label>
            <span class="grid-out">${settings.background ?? "透明"}</span>
          </div>
        </section>
        <section class="cv-section">
          <h2>模块的不透明度</h2>
          <div class="alpha">
            <input type="range" id="alpha" min="30" max="100" step="5" value="${percent}" aria-label="模块的不透明度" />
            <output id="alpha-out">${percent}%</output>
          </div>
        </section>
        <ul class="cv-info">${info}</ul>
      </main>
    </div>`;
}
