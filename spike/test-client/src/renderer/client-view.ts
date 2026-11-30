/**
 * 客户端窗口的内容。舞台里的假窗口和真窗口都调用它，
 * 这样形变动画的最后一帧和真窗口的第一帧画的是同一份东西。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 stage.ts 与 client.ts 调用
function renderClient(
  root: HTMLElement,
  model: ClientModel,
  /** 换页、换版本时为真：内容一块接一块地入场 */
  enter = false,
): void {
  const { page } = model;
  const style = model.settings.homeStyle;
  const body =
    page === "home"
      ? homePage()
      : page === "look"
        ? lookPage(model)
        : layoutPage(model);
  const nav = (id: Page, name: string, label: string) =>
    `<button type="button" class="nav-item${page === id ? " selected" : ""}" data-page="${id}" title="${label}" aria-label="${label}">${iconFor(name)}<span>${label}</span></button>`;
  // 还没做的页面：先占个位置，看导航摆满时的样子
  const soon = (name: string, label: string) =>
    `<span class="nav-item soon" title="${label}（这一页还没做）">${iconFor(name)}<span>${label}</span></span>`;
  const pick = (id: HomeStyle, name: string, label: string) =>
    `<button type="button" class="${style === id ? "selected" : ""}" data-style-pick="${id}" title="${label}" aria-label="${label}" aria-pressed="${style === id}">${iconFor(name)}</button>`;
  const pin = model.pinned ? " active" : "";
  const title =
    page === "home"
      ? ""
      : `<h1>${page === "look" ? "外观" : "布局"}</h1>
         <p class="cv-sub">${page === "look" ? "调灵动岛的观感，改动立刻生效" : "把模块拖进网格，摆成你想要的样子"}</p>`;
  const pinButton =
    page === "home"
      ? ""
      : `<span class="pin-wrap${pin}">${iconButton("pin", model.pinned ? "取消固定，小岛恢复悬停才展开" : "固定展开小岛，边摆边看", "pin")}</span>`;

  root.innerHTML = `
    <div class="cv${enter ? " enter" : ""}" data-style="${style}" data-page="${page}">
      <aside class="cv-side">
        <div class="cv-lights"><i></i><i></i><i></i></div>
        <nav class="cv-nav">
          ${nav("home", "home", "首页")}
          ${soon("chat", "会话")}
          ${soon("list", "任务")}
          ${nav("layout", "grid", "布局")}
          ${nav("look", "look", "外观")}
        </nav>
        <div class="side-recents">
          <div class="side-label">最近的会话</div>
          <div class="side-row"><i class="live"></i><span>改登录页的报错文案</span></div>
          <div class="side-row"><i class="live"></i><span>查支付回调偶发超时</span></div>
          <div class="side-row"><i></i><span>整理上周的会议记录</span></div>
          <div class="side-row"><i></i><span>回答小林关于导出的提问</span></div>
        </div>
      </aside>
      <main class="cv-main">
        <header class="cv-top">
          <div>${title}</div>
          <div class="cv-actions">
            <div class="seg" role="group" aria-label="界面版本">
              ${pick("glass", "vGlass", "第 1 版：通透，整窗毛玻璃")}
              ${pick("dark", "vDark", "第 2 版：深色，导航在底部")}
              ${pick("split", "vSplit", "第 3 版：分栏，浅色内容区")}
            </div>
            ${pinButton}
            ${iconButton("collapse", "收回灵动岛", "collapse")}
            ${iconButton("power", "退出测试", "quit")}
          </div>
        </header>
        <div class="cv-body">${body}</div>
      </main>
    </div>`;
}

function iconFor(name: string): string {
  return iconByName(name);
}

/** 「布局」页：网格画布、列行加减器、模块库 */
function layoutPage(model: ClientModel): string {
  const { settings, grid, panel, layout, catalog } = model;
  // 空位只画在没被模块占住的格子上
  const taken = (x: number, y: number) =>
    layout.some((m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h);
  const slots: string[] = [];
  for (let y = 0; y < settings.rows; y++) {
    for (let x = 0; x < settings.cols; x++) {
      if (taken(x, y)) continue;
      slots.push(
        `<div class="ed-slot" style="${gridArea({ x, y, w: 1, h: 1 })}"></div>`,
      );
    }
  }
  const modules = layout
    .map((m) => {
      const entry = catalog.find((c) => c.kind === m.kind);
      if (!entry) return "";
      return `<div class="ed-mod" data-id="${escapeHtml(m.id)}" style="${gridArea(m)}">
        ${renderModule(entry, "")}
        <button type="button" class="ed-del" data-action="delete" data-id="${escapeHtml(m.id)}" title="删除" aria-label="删除 ${escapeHtml(entry.label)}">${iconByName("close")}</button>
      </div>`;
    })
    .join("");
  const gallery = catalog
    .map((entry) => {
      const { cell, gap } = grid;
      const width = entry.w * cell + (entry.w - 1) * gap;
      const height = entry.h * cell + (entry.h - 1) * gap;
      return `<div class="gal-item" data-kind="${entry.kind}">
        <div class="gal-preview" style="width:${width}px;height:${height}px">${renderModule(entry, "")}</div>
        <div class="gal-label">${escapeHtml(entry.label)}<small>${entry.w}×${entry.h}</small></div>
      </div>`;
    })
    .join("");
  const stepper = (axis: "cols" | "rows", unit: string) => `
    <div class="stepper">
      ${iconButton("minus", `少一${unit}`, `step:${axis}:-1`)}
      <span class="stepper-value">${settings[axis]}<small>${unit}</small></span>
      ${iconButton("plus", `多一${unit}`, `step:${axis}:1`)}
    </div>`;
  const used = layout.reduce((sum, m) => sum + m.w * m.h, 0);
  const total = settings.cols * settings.rows;

  return `
    <section class="cv-section">
      <div class="ed-bar">
        ${stepper("cols", "列")}
        <span class="times">×</span>
        ${stepper("rows", "行")}
        <span class="grid-out">已用 ${used} / ${total} 格 · 面板 ${panel.width} × ${panel.height}</span>
        ${iconButton("reset", "恢复默认布局", "reset")}
        ${iconButton("trash", "清空所有模块", "clear")}
      </div>
      <div class="ed-canvas">
        <div class="ed-grid" style="grid-template-columns:repeat(${settings.cols}, ${grid.cell}px);grid-auto-rows:${grid.cell}px;gap:${grid.gap}px">
          ${slots.join("")}
          ${modules}
          <div class="ed-drop" hidden></div>
        </div>
      </div>
      <p class="cv-hint">拖模块换位置；拖出画布或点右上角的叉删除；1×1 是 ${grid.cell} × ${grid.cell}，放一个按钮。</p>
    </section>
    <section class="cv-section">
      <h2>模块库</h2>
      <div class="gal">${gallery}</div>
      <p class="cv-hint">拖进上面的网格，或点一下放到第一个空位。同一个模块可以放多次。</p>
    </section>`;
}

/** 「外观」页：收起尺寸、材质、背景、不透明度 */
function lookPage(model: ClientModel): string {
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
  const percent = Math.round(settings.alpha * 100);
  const info = model.info
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("");

  return `
    <section class="cv-section">
      <h2>收起时的尺寸</h2>
      <div class="tiers">${tierCards}</div>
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
    <ul class="cv-info">${info}</ul>`;
}
