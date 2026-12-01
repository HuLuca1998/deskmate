/**
 * 舞台里的假窗口：画一张和真窗口同色的轻量骨架（红绿灯 + 侧栏 + 顶栏分隔线）；
 * 关闭客户端时如果传了快照（snapshot），直接贴上真窗口的最后一帧，缩回灵动岛时不穿帮。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 stage.ts 调用
function renderClient(
  root: HTMLElement,
  model: ClientModel,
  snapshot?: string,
): void {
  const { resolveTheme, themeVars } = window.spike.themes;
  const vars = themeVars(
    resolveTheme(model.settings.theme, model.settings.custom),
  );
  const style = Object.entries(vars)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  if (snapshot) {
    root.innerHTML = `<div class="app fake" style="${style}"><img class="fake-shot" src="${snapshot}" alt="" /></div>`;
    return;
  }
  root.innerHTML = `
    <div class="app fake fake-skel" style="${style}">
      <div class="fake-side"><div class="cv-lights"><i></i><i></i><i></i></div></div>
      <div class="fake-main"><div class="fake-bar"></div></div>
    </div>`;
}

/** 「布局」页：网格画布、列行加减器、模块库 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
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

/** 一行设置：左边名字和一句说明，右边一个控件 */
function settingRow(name: string, note: string, control: string): string {
  return `<div class="set-row"><div class="set-text"><b>${name}</b><small>${note}</small></div>${control}</div>`;
}

/** 控件比较大的一项：名字和说明在上，控件占满一整行在下 */
function settingBlock(name: string, note: string, control: string): string {
  return `<div class="set-row set-block"><div class="set-text"><b>${name}</b><small>${note}</small></div>${control}</div>`;
}

/** 开关。action 为空时是占位的：只在页面上拨动，不接任何功能 */
function settingSwitch(label: string, on: boolean, action = ""): string {
  const attr = action ? `data-action="${action}"` : "data-demo";
  return `<button type="button" class="sw${on ? " on" : ""}" ${attr} role="switch" aria-checked="${on}" title="${label}" aria-label="${label}"><i></i></button>`;
}

interface SettingsTab {
  id: string;
  title: string;
  icon: string;
}

/** 设置左边的分类，一组一组用细线隔开 */
const SETTINGS_TABS: SettingsTab[][] = [
  [
    { id: "general", title: "通用", icon: "settings" },
    { id: "look", title: "外观", icon: "look" },
    { id: "island", title: "灵动岛", icon: "island" },
  ],
  [
    { id: "notify", title: "通知", icon: "bell" },
    { id: "plugins", title: "插件", icon: "grid" },
  ],
  [{ id: "about", title: "关于", icon: "info" }],
];

/** 某个分类右边的内容。标了「占位」的开关只为看样子，没有接功能 */
function settingsBody(
  model: ClientModel,
  tab: string,
  menuMode: string,
): string {
  const { settings } = model;
  if (tab === "look") {
    const { list, customId, radius, resolveTheme } = window.spike.themes;
    // 每个主题一张小样：窗口底、两块面板、一块模块、一道强调色
    const card = (theme: Theme) => `
      <button type="button" class="theme-card${settings.theme === theme.id ? " selected" : ""}" data-theme-pick="${theme.id}" aria-pressed="${settings.theme === theme.id}">
        <span class="theme-demo" style="background:${theme.bg}">
          <i style="background:${theme.panel}"></i>
          <i style="background:${theme.panel}"><u style="background:${theme.tile}"></u><u style="background:${theme.accent}"></u></i>
        </span>
        <span class="theme-name">${escapeHtml(theme.name)}</span>
      </button>`;
    const cards =
      list.map(card).join("") + card(resolveTheme(customId, settings.custom));
    const custom = settings.custom;
    const scheme = (id: "dark" | "light", name: string, label: string) =>
      `<button type="button" class="${custom.scheme === id ? "selected" : ""}" data-ct-scheme="${id}" title="${label}" aria-label="${label}" aria-pressed="${custom.scheme === id}">${iconByName(name)}</button>`;
    const color = (id: string, value: string, label: string) =>
      `<label class="swatch custom" title="${label}" aria-label="${label}" style="background:${value}"><input type="color" id="${id}" value="${value}" /></label>`;
    // 自定义的那几样只在选了「自定义」时才显示
    const customRows =
      settings.theme === customId
        ? settingRow(
            "深色还是浅色",
            "决定文字和分隔线用亮的还是暗的。",
            `<div class="seg" role="group" aria-label="深色还是浅色">${scheme("dark", "moon", "深色")}${scheme("light", "awake", "浅色")}</div>`,
          ) +
          settingRow(
            "强调色",
            "选中、进度条和主要动作的颜色。",
            color("ct-accent", custom.accent, "强调色"),
          ) +
          settingRow(
            "窗口底色",
            "面板之间的缝里透出来的颜色。",
            color("ct-bg", custom.bg, "窗口底色"),
          ) +
          settingRow(
            "面板底色",
            "每个面板自己的颜色。",
            color("ct-panel", custom.panel, "面板底色"),
          ) +
          settingRow(
            "圆角",
            "面板和模块的角有多圆。",
            `<div class="alpha"><input type="range" id="ct-radius" min="${radius.min}" max="${radius.max}" step="1" value="${custom.radius}" aria-label="圆角" /><output id="ct-radius-out">${custom.radius}</output></div>`,
          )
        : "";
    const menuPick = (id: string, name: string, label: string) =>
      `<button type="button" class="${menuMode === id ? "selected" : ""}" data-menu-mode="${id}" title="${label}" aria-label="${label}" aria-pressed="${menuMode === id}">${iconByName(name)}</button>`;
    const menuRow = settingRow(
      "菜单",
      "三档：图标加文字、只有图标、隐藏。窗口左上角的按钮也可以轮着切换。",
      `<div class="seg wide" role="group" aria-label="菜单">${menuPick("full", "menuFull", "图标加文字")}${menuPick("icons", "menuIcons", "只有图标")}${menuPick("hidden", "menuHidden", "隐藏")}</div>`,
    );
    return (
      menuRow +
      settingBlock(
        "主题",
        "选一套配色；最后一个是自定义，选中后可以自己调。",
        `<div class="theme-grid">${cards}</div>`,
      ) +
      customRows +
      settingRow(
        "恢复默认版面",
        "把所有面板摆回刚装好时的样子。",
        iconButton("reset", "恢复默认版面", "reset-dock"),
      )
    );
  }
  if (tab === "island") {
    const tiers = model.staticTiers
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
        const disabled =
          m.id !== "web" && !model.glass.loaded ? " disabled" : "";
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
    return (
      settingRow(
        "固定展开",
        "鼠标不在上面也保持展开，方便边调边看。",
        settingSwitch("固定展开", model.pinned, "pin"),
      ) +
      settingRow(
        "模拟摄像头",
        "没有刘海的屏幕上，在岛正中画一块和刘海一样的黑区，看团子怎么绕着它活动。打开后岛收起时会变宽。",
        settingSwitch("模拟摄像头", model.settings.camera, "camera-toggle"),
      ) +
      settingBlock(
        "收起时的尺寸",
        "灵动岛平时在屏幕顶上占多大。",
        `<div class="tiers">${tiers}</div>`,
      ) +
      settingBlock(
        "模块的材质",
        "展开面板里每个模块的质感。",
        `<div class="tiers four">${materials}</div>`,
      ) +
      settingRow(
        "面板背景",
        `展开面板的底色，现在是${settings.background ?? "透明"}。`,
        `<div class="swatches">${swatches}<label class="swatch custom" title="自选颜色" aria-label="自选颜色"><input type="color" id="background" value="${custom}" /></label></div>`,
      ) +
      settingRow(
        "模块的不透明度",
        "数值越小越透。",
        `<div class="alpha"><input type="range" id="alpha" min="30" max="100" step="5" value="${percent}" aria-label="模块的不透明度" /><output id="alpha-out">${percent}%</output></div>`,
      )
    );
  }
  if (tab === "notify") {
    return (
      settingRow(
        "助理找我时",
        "有事等你点头、或它有话要说的时候提醒你。占位。",
        settingSwitch("助理找我时", true),
      ) +
      settingRow(
        "有新任务指派给我",
        "别人给你的 bot 派了活，或 GitHub 上有 issue 指派给你。占位。",
        settingSwitch("有新任务指派给我", true),
      ) +
      settingRow(
        "提示音",
        "提醒的时候响一声。占位。",
        settingSwitch("提示音", false),
      )
    );
  }
  if (tab === "plugins") {
    return [
      {
        name: "个人助理",
        note: "常驻，会主动找你；对外动作等你点头。",
        on: true,
      },
      {
        name: "Discord",
        note: "你自己的 bot：接别人派的活、找你确认。",
        on: true,
      },
      { name: "GitHub", note: "任务落成 issue，agent 提 PR。", on: true },
      { name: "局域网", note: "发现办公室里别的设备，互相提问。", on: false },
    ]
      .map((p) =>
        settingRow(p.name, `${p.note}占位。`, settingSwitch(p.name, p.on)),
      )
      .join("");
  }
  if (tab === "about") {
    return model.info
      .map(
        (line) =>
          `<div class="set-row"><div class="set-text"><small>${escapeHtml(line)}</small></div></div>`,
      )
      .join("");
  }
  return (
    settingRow(
      "保持在线",
      "开着时不让这台电脑因为闲置而睡眠，助理和 bot 就一直在。占位。",
      settingSwitch("保持在线", true),
    ) +
    settingRow(
      "开机时自动启动",
      "登录这台电脑后自动打开。占位。",
      settingSwitch("开机时自动启动", false),
    ) +
    settingRow(
      "退出",
      "关掉整个测试程序，灵动岛也一起退出。",
      iconButton("power", "退出测试", "quit"),
    )
  );
}

/** 设置对话框全局搜索时把所有分类拼在一起，按关键词筛出匹配的项 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function settingsAllSections(model: ClientModel, menuMode: string): string {
  return SETTINGS_TABS.flat()
    .map(
      (t) =>
        `<section class="set-sec" data-set-sec="${t.id}"><h3>${t.title}</h3>${settingsBody(model, t.id, menuMode)}</section>`,
    )
    .join("");
}

/**
 * 「设置」对话框：左边分类和搜索，右边一行一项、控件靠右（版式参照用户给的截图）。
 * 放进来的是「定一次、很少再动」的东西；天天要用的（打开哪个面板、摆模块）不放这里。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function settingsDialog(
  model: ClientModel,
  tab: string,
  menuMode: string,
): string {
  const all = SETTINGS_TABS.flat();
  const current = all.find((t) => t.id === tab) ?? (all[0] as SettingsTab);
  const nav = SETTINGS_TABS.map(
    (group) =>
      `<div class="set-group">${group
        .map(
          (t) =>
            `<button type="button" class="menu-item${t.id === current.id ? " active" : ""}" data-set-tab="${t.id}">${iconByName(t.icon)}<span>${t.title}</span></button>`,
        )
        .join("")}</div>`,
  ).join("");
  return `
    <div class="set-dialog" role="dialog" aria-label="设置">
      <header class="set-head"><b>设置</b>${iconButton("close", "关闭设置", "settings-close")}</header>
      <div class="set-main">
        <nav class="set-nav">
          <label class="set-search">${iconByName("search")}<input type="text" id="set-search" placeholder="搜索全部设置" aria-label="搜索全部设置" /></label>
          ${nav}
        </nav>
        <div class="set-body">
          <h2>${current.title}</h2>
          ${settingsBody(model, current.id, menuMode)}
          <p class="set-empty" hidden>没有找到匹配的设置项。</p>
        </div>
      </div>
    </div>`;
}
