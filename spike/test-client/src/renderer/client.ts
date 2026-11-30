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

  // ---------- 停靠布局：整个窗口就是一个 dockview，所有内容都是里面的面板 ----------

  const dv = (window as unknown as Record<string, DockviewCore>)[
    "dockview-core"
  ] as DockviewCore;
  /** 用户摆好的版面存在这里，重启后还在 */
  const DOCK_KEY = "deskmate-test-dock-v2";
  let dock: DockviewApi | undefined;
  let app: HTMLElement | undefined;
  /** 每个面板装内容的那个元素 */
  const panes = new Map<string, HTMLElement>();
  /** 首页现在是哪一种摆法（模拟 AI 换首页） */
  let scene = 0;
  /** 首页上摆了哪些组件、各在哪一格。存在窗口自己的本地存储里 */
  const HOME_KEY = "deskmate-test-home-v2";
  let homeLayout: Placed[] = sceneLayout(0);
  /** 首页是不是在编辑状态 */
  let homeEditing = false;
  /** 组件库现在看的是哪一类 */
  let libGroup = "全部";
  /** 首页现在被放大或缩小到了多少倍 */
  let homeScale = 1;
  /** 首页最多放大到多少倍，免得在很大的面板里字大得离谱 */
  const HOME_MAX_SCALE = 2;

  /**
   * 首页整页是一张固定格数的方格，随面板的大小等比放大缩小：
   * 宽和高哪个先顶到边就按哪个算。只改 transform，拖着改面板大小时不重排。
   */
  function fitHome(): void {
    const pane = panes.get("home");
    const home = pane?.querySelector<HTMLElement>(".home");
    if (!pane || !home) return;
    const margin = 28;
    const width = home.offsetWidth;
    const height = home.offsetHeight;
    if (!width || !height) return;
    const fit = Math.min(
      (pane.clientWidth - margin * 2) / width,
      (pane.clientHeight - margin * 2) / height,
    );
    homeScale = Math.min(HOME_MAX_SCALE, Math.max(0.2, fit));
    home.style.transform = `translate(-50%, -50%) scale(${homeScale})`;
    const rect = pane.getBoundingClientRect();
    window.spike.homeGeom({
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      scale: homeScale,
    });
  }
  const homeObserver = new ResizeObserver(() => fitHome());
  let saveTimer: number | undefined;
  let enterTimer: number | undefined;
  /** 菜单的三档：图标加文字、只有图标、消失 */
  type MenuMode = "full" | "icons" | "hidden";
  const MENU_MODES: MenuMode[] = ["full", "icons", "hidden"];
  /** 图标加文字那一档最窄能拖到多窄 */
  const MENU_MIN = 150;
  /** 图标加文字那一档最宽能拖到窗口宽度的多少（用户定的：20%） */
  const MENU_MAX_SHARE = 0.2;
  /** 只有图标那一档的宽度 */
  const MENU_RAIL = 60;
  /** 窗口左上角红绿灯的右边缘离窗口左边多远（这台机器的系统上实测 78 左右），再留一点空 */
  const LIGHTS_END = 86;
  const MENU_KEY = "deskmate-test-menu-mode";
  let menuMode: MenuMode = "full";
  /** 图标加文字那一档的宽度，离开这一档前记下来，回来时用 */
  let menuWidth = 188;
  let menuAnimating = false;

  function fillPane(id: string): void {
    const el = panes.get(id);
    if (!el || !model) return;
    if (id === "home") {
      el.innerHTML = homePage(homeLayout, scene, homeEditing);
      el.classList.toggle("editing", homeEditing);
      homeObserver.observe(el);
      fitHome();
    } else if (id === "layout") el.innerHTML = layoutPage(model);
    else if (id === "chat") el.innerHTML = chatPage();
    else if (id === "tasks") el.innerHTML = tasksPage();
    else if (id === "library") el.innerHTML = libraryPage(libGroup);
    else if (id === "menu") {
      const open = new Set(dock?.panels.map((panel) => panel.id) ?? []);
      el.innerHTML = menuPanel(open, dock?.activePanel?.id);
    }
  }

  /** 数据变了：重画跟着数据走的那几个面板。首页、会话、任务是占位内容，不用动 */
  function render(): void {
    fillPane("layout");
    fillPane("menu");
    renderSettings();
  }

  // ---------- 设置：盖在整个窗口上的一个对话框 ----------

  let settingsLayer: HTMLElement | undefined;
  let settingsTab = "general";

  /**
   * 设置开着的时候按数据重画。对话框本身只在打开时建一次，之后只换右边的内容、
   * 改左边哪一项亮着——整个重建的话，对话框的入场动画每次都会重播，看着就是在抖。
   */
  function renderSettings(tabChanged = false): void {
    if (!settingsLayer || !model) return;
    const html = settingsDialog(model, settingsTab, menuMode);
    const body = settingsLayer.querySelector<HTMLElement>(".set-body");
    if (!body) {
      settingsLayer.innerHTML = html;
      return;
    }
    const fresh = document.createElement("div");
    fresh.innerHTML = html;
    body.innerHTML = fresh.querySelector(".set-body")?.innerHTML ?? "";
    for (const item of settingsLayer.querySelectorAll<HTMLElement>(
      "[data-set-tab]",
    )) {
      item.classList.toggle("active", item.dataset.setTab === settingsTab);
    }
    if (!tabChanged) return;
    // 换了一页：回到顶上，清掉上一页的搜索，内容淡入（只动透明度，不动位置）
    body.scrollTop = 0;
    const search = settingsLayer.querySelector<HTMLInputElement>("#set-search");
    if (search) search.value = "";
    body.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: 140,
      easing: "ease-out",
    });
  }

  function openSettings(): void {
    if (!app || !model || settingsLayer) return;
    const layer = document.createElement("div");
    layer.className = "set-layer";
    app.append(layer);
    // 标签栏是窗口的拖动区，盖在它上面的东西点不到；开着设置时先把拖动区关掉
    app.classList.add("modal");
    settingsLayer = layer;
    renderSettings();
  }

  function closeSettings(): void {
    const layer = settingsLayer;
    if (!layer) return;
    settingsLayer = undefined;
    app?.classList.remove("modal");
    layer
      .animate([{ opacity: 1 }, { opacity: 0 }], { duration: 130 })
      .finished.then(
        () => layer.remove(),
        () => layer.remove(),
      );
  }

  /** 把当前主题的样式变量写到最外层元素上 */
  function applyTheme(): void {
    if (!app || !model) return;
    const { resolveTheme, themeVars } = window.spike.themes;
    const theme = resolveTheme(model.settings.theme, model.settings.custom);
    for (const [name, value] of Object.entries(themeVars(theme))) {
      app.style.setProperty(name, value);
    }
  }

  /** 让面板和模块一块接一块地入场 */
  function playEnter(): void {
    if (!app) return;
    app.classList.remove("enter");
    void app.offsetWidth;
    app.classList.add("enter");
    window.clearTimeout(enterTimer);
    enterTimer = window.setTimeout(() => app?.classList.remove("enter"), 1500);
  }

  /**
   * 每次版面变动后给各个分组做记号：
   * 哪一组装着菜单；--g 是入场的先后顺序（从左到右、从上到下）。
   */
  function markGroups(): void {
    const groups = [...root.querySelectorAll<HTMLElement>(".dv-groupview")]
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);
    groups.forEach(({ el, rect }, index) => {
      const menu = el.querySelector(".pane-menu") !== null;
      el.toggleAttribute("data-menu", menu);
      // 贴着窗口上沿的那一排：它们的标签栏兼做标题栏，可以拖着挪窗口
      el.toggleAttribute("data-top", rect.top < 12);
      // 其中左边缘落在红绿灯底下的那一组（菜单变窄或消失后才会有）：
      // 标签往右让开红绿灯，并在最前面显示切换菜单的按钮
      const lead = !menu && rect.top < 12 && rect.left < LIGHTS_END;
      el.toggleAttribute("data-lead", lead);
      if (lead) {
        el.style.setProperty("--lead-pad", `${LIGHTS_END - rect.left}px`);
      } else {
        el.style.removeProperty("--lead-pad");
      }
      el.style.setProperty("--g", String(index));
    });
  }

  function defaultDock(api: DockviewApi): void {
    api.clear();
    api.addPanel({ id: "home", component: "home", title: "首页" });
    api.addPanel({
      id: "menu",
      component: "menu",
      title: "菜单",
      position: { referencePanel: "home", direction: "left" },
      initialWidth: 188,
    });
    api.addPanel({
      id: "chat",
      component: "chat",
      title: "会话",
      position: { referencePanel: "home", direction: "right" },
      initialWidth: 330,
    });
    api.addPanel({
      id: "tasks",
      component: "tasks",
      title: "任务",
      position: { referencePanel: "chat", direction: "below" },
      initialHeight: 250,
    });
  }

  /**
   * 把菜单换到三档里的某一档。宽度是版面属性，没法只用 transform 来做，
   * 所以逐帧改分栏的宽度，并把每一帧的耗时量出来（控制台的 FRAMES menu 那一行）。
   */
  function setMenuMode(next: MenuMode, animate = true): void {
    const panel = dock?.getPanel("menu");
    if (!panel || !app || menuAnimating || next === menuMode) return;
    const group = panel.group.api;
    const previous = menuMode;
    if (previous === "full") menuWidth = Math.max(panel.api.width, MENU_MIN);
    menuMode = next;
    app.dataset.menu = next;
    localStorage.setItem(MENU_KEY, next);
    renderSettings();
    // 动画期间放开宽度限制，到位之后再按这一档的规矩收紧
    group.setConstraints({ minimumWidth: 0, maximumWidth: 2000 });
    if (previous === "hidden") {
      group.setVisible(true);
      panel.api.setSize({ width: 1 });
    }
    const from = previous === "hidden" ? 1 : panel.api.width;
    if (next === "full") menuWidth = Math.min(menuWidth, menuMax());
    const to = next === "full" ? menuWidth : next === "icons" ? MENU_RAIL : 1;
    const finish = () => {
      if (next === "hidden") {
        group.setVisible(false);
        return;
      }
      panel.api.setSize({ width: to });
      // 只有图标那一档宽度是定死的；图标加文字那一档可以拖宽，但不能比最小宽度窄
      group.setConstraints(
        next === "icons"
          ? { minimumWidth: MENU_RAIL, maximumWidth: MENU_RAIL }
          : fullConstraints(),
      );
    };
    if (!animate) {
      finish();
      return;
    }
    const duration = 260;
    const start = performance.now();
    const deltas: number[] = [];
    let last = start;
    menuAnimating = true;
    const tick = (now: number) => {
      deltas.push(now - last);
      last = now;
      const t = Math.min((now - start) / duration, 1);
      // 先快后慢
      const eased = 1 - (1 - t) ** 3;
      panel.api.setSize({ width: Math.round(from + (to - from) * eased) });
      if (t < 1) {
        requestAnimationFrame(tick);
        return;
      }
      menuAnimating = false;
      finish();
      const sorted = [...deltas].sort((a, b) => a - b);
      const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
      window.spike.stats({
        label: "menu",
        frames: deltas.length,
        medianMs: Number(median.toFixed(1)),
        maxMs: Number((sorted.at(-1) ?? 0).toFixed(1)),
        slowFrames: deltas.filter((d) => d > median * 1.5).length,
      });
    };
    requestAnimationFrame(tick);
  }

  /** 图标加文字那一档现在最宽能到多少：窗口宽度的 20%，但不会比最小宽度还小 */
  function menuMax(): number {
    return Math.max(MENU_MIN, Math.round(window.innerWidth * MENU_MAX_SHARE));
  }

  /** 图标加文字那一档的宽度限制：可以拖着改，但在最小宽度和窗口的 20% 之间 */
  function fullConstraints(): { minimumWidth: number; maximumWidth: number } {
    return { minimumWidth: MENU_MIN, maximumWidth: menuMax() };
  }

  /** 左上角那个按钮：三档轮着换——图标加文字 → 只有图标 → 消失 → 图标加文字 */
  function cycleMenu(): void {
    const index = MENU_MODES.indexOf(menuMode);
    setMenuMode(MENU_MODES[(index + 1) % MENU_MODES.length] ?? "full");
  }

  /** 打开一个面板；已经开着就切过去 */
  function openPanel(id: string): void {
    if (!dock) return;
    const existing = dock.getPanel(id);
    if (existing) {
      existing.api.setActive();
      return;
    }
    const meta = DOCK_PANELS.find((p) => p.id === id);
    if (!meta) return;
    // 放进现有的内容分组里，和别的面板叠成标签页；一个都不剩时就单独成组
    const anchor = dock.panels.find((panel) => panel.id !== "menu");
    dock.addPanel({
      id,
      component: id,
      title: meta.title,
      position: anchor
        ? { referencePanel: anchor.id, direction: "within" }
        : undefined,
    });
  }

  /** 这个窗口是不是某个被拿出来置顶的面板。是的话地址里带着面板的名字 */
  const solo = new URLSearchParams(location.search).get("solo");

  /** 置顶小窗口：不用 dockview，只画一个面板，顶上一条可以拖着挪窗口的抬头 */
  function bootSolo(id: string): void {
    const meta = DOCK_PANELS.find((p) => p.id === id);
    root.innerHTML = `
      <div class="app solo enter">
        <header class="solo-head">
          ${iconByName(meta?.icon ?? "grid")}<span>${meta?.title ?? ""}</span>
          ${
            id === "library"
              ? iconButton("check", "摆好了", "home-edit")
              : `<i class="solo-pin" title="固定在所有窗口之上">${iconByName("pin")}</i>${iconButton("collapse", "放回客户端", "dock-back")}`
          }
        </header>
        <div class="pane pane-${id}"></div>
      </div>`;
    app = root.querySelector<HTMLElement>(".app") ?? undefined;
    applyTheme();
    const pane = root.querySelector<HTMLElement>(".pane");
    if (!pane) return;
    panes.set(id, pane);
    fillPane(id);
  }

  function boot(first: ClientModel): void {
    loadHome();
    // 没有单独的标题栏：贴着窗口上沿的那一排标签栏就是标题栏（见 markGroups 和 dock.css）
    root.innerHTML = `<div class="app"><div id="dock"></div></div>`;
    app = root.querySelector<HTMLElement>(".app") ?? undefined;
    applyTheme();
    const host = root.querySelector<HTMLElement>("#dock");
    if (!app || !host) return;

    const api = dv.createDockview(host, {
      theme: {
        name: "deskmate",
        className: "dockview-theme-deskmate",
        gap: 1,
        dndOverlayMounting: "absolute",
        dndPanelOverlay: "group",
      },
      defaultTabComponent: "tab",
      createComponent: (options) => {
        const element = document.createElement("div");
        element.className = `pane pane-${options.name}`;
        return {
          element,
          init: () => {
            panes.set(options.id, element);
            fillPane(options.id);
          },
          dispose: () => {
            panes.delete(options.id);
          },
        };
      },
      // 每个分组标签栏最前面留一个按钮位，只在菜单收起后、最靠左上的那一组显示：展开菜单
      createPrefixHeaderActionComponent: () => {
        const element = document.createElement("div");
        element.className = "hpre";
        return {
          element,
          init: () => {
            element.innerHTML = `<button type="button" class="tb-btn" data-action="menu-toggle" title="切换菜单：图标加文字、只有图标、隐藏" aria-label="切换菜单">${iconByName("sidebar")}</button>`;
          },
          dispose: () => {},
        };
      },
      // 每个分组标签栏的右端：拿出去置顶；只有一个面板的组再多一个关闭
      createRightHeaderActionComponent: () => {
        const element = document.createElement("div");
        element.className = "hact";
        return {
          element,
          init: (params) => {
            // 两个按钮都先放上，谁显示由样式按分组的情况来定：
            // 菜单所在的组显示「收起菜单」；只有一个面板的组显示「关闭」
            const float = `<button type="button" class="hact-btn hact-float" title="拿出来，置顶在桌面" aria-label="拿出来，置顶在桌面">${iconByName("pin")}</button>`;
            element.innerHTML = `${float}<button type="button" class="hact-btn hact-close" title="关闭" aria-label="关闭">${iconByName("close")}</button>`;
            // 把这一组当前亮着的面板拿出去置顶；它在客户端里的位置先空出来
            element
              .querySelector(".hact-float")
              ?.addEventListener("click", () => {
                const panel = params.group.activePanel;
                if (!panel || panel.id === "menu") return;
                window.spike.floatPanel(panel.id);
                panel.api.close();
              });
            element
              .querySelector(".hact-close")
              ?.addEventListener("click", () => {
                params.group.activePanel?.api.close();
              });
          },
          dispose: () => {},
        };
      },
      // 标签：图标加名字，菜单之外的都带一个关闭的叉
      createTabComponent: (options) => {
        const element = document.createElement("div");
        element.className = "dtab";
        return {
          element,
          init: (params) => {
            // 菜单的标签只是一个拖动把手：抓着它可以把菜单挪到别处
            if (options.id === "menu") {
              element.className = "dtab dtab-grip";
              element.title = "拖动可以把菜单挪到别处";
              element.innerHTML = iconByName("grip");
              return;
            }
            const meta = DOCK_PANELS.find((p) => p.id === options.id);
            const close =
              options.id === "menu"
                ? ""
                : `<button type="button" class="dtab-close" title="关闭" aria-label="关闭">${iconByName("close")}</button>`;
            element.innerHTML = `${iconByName(meta?.icon ?? "grid")}<span>${escapeHtml(params.title)}</span>${close}`;
            element
              .querySelector(".dtab-close")
              ?.addEventListener("click", (event) => {
                event.stopPropagation();
                params.api.close();
              });
          },
        };
      },
    });
    dock = api;

    let restored = false;
    if (!first.scripted) {
      try {
        const saved = localStorage.getItem(DOCK_KEY);
        if (saved) {
          api.fromJSON(JSON.parse(saved));
          restored = api.panels.length > 0;
        }
      } catch {
        restored = false;
      }
    }
    if (!restored) defaultDock(api);
    // 「布局」面板（在客户端里摆灵动岛的模块）不再出现在菜单里，只有自测脚本会点名要它
    if (first.page === "layout" && !api.getPanel("layout")) {
      api.addPanel({
        id: "layout",
        component: "layout",
        title: "布局",
        position: { referencePanel: "home", direction: "within" },
      });
    }
    // 上次没关编辑就退出了：组件库面板不留着
    api.getPanel("library")?.api.close();
    api.getPanel(first.page)?.api.setActive();
    if (first.page === "settings") openSettings();
    // 菜单上次停在哪一档，这次打开时还是那一档
    const saved = first.scripted ? null : localStorage.getItem(MENU_KEY);
    app.dataset.menu = "full";
    api.getPanel("menu")?.group.api.setConstraints(fullConstraints());
    api.getPanel("menu")?.group.api.setVisible(true);
    const wanted = MENU_MODES.find((m) => m === saved);
    if (wanted) setMenuMode(wanted, false);

    const changed = () => {
      requestAnimationFrame(markGroups);
      fillPane("menu");
      if (first.scripted) return;
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        localStorage.setItem(DOCK_KEY, JSON.stringify(api.toJSON()));
      }, 300);
    };
    api.onDidLayoutChange(changed);
    api.onDidActivePanelChange(() => fillPane("menu"));
    window.addEventListener("resize", () => {
      requestAnimationFrame(markGroups);
      // 窗口变窄了，菜单的上限跟着变小；已经超出的会被收回来
      if (menuMode === "full" && !menuAnimating) {
        api.getPanel("menu")?.group.api.setConstraints(fullConstraints());
      }
    });
    requestAnimationFrame(markGroups);
    fillPane("menu");

    // 窗口藏着的时候把内容藏起来；一露面，面板再一块接一块地入场。
    // 这样从灵动岛长出来的空窗口和真窗口的第一帧是同一个样子。
    const sync = () => {
      if (document.visibilityState === "hidden") {
        app?.classList.add("away");
        return;
      }
      app?.classList.remove("away");
      playEnter();
    };
    document.addEventListener("visibilitychange", sync);
    if (document.visibilityState === "hidden") app.classList.add("away");
  }

  // ---------- 首页的编辑：摆组件、从组件库里拖进来、拖到灵动岛 ----------

  function saveHome(): void {
    if (model?.scripted) return;
    localStorage.setItem(HOME_KEY, JSON.stringify(homeLayout));
  }

  function loadHome(): void {
    if (model?.scripted) return;
    try {
      const saved = JSON.parse(localStorage.getItem(HOME_KEY) ?? "null");
      if (!Array.isArray(saved)) return;
      // 一个一个按规矩放回去：种类不认识的、出界的、和前面重叠的都丢掉
      let next: Placed[] = [];
      for (const item of saved as Placed[]) {
        const widget = HOME_WIDGETS.find((w) => w.kind === item?.kind);
        if (!widget || typeof item.id !== "string") continue;
        if (next.some((m) => m.id === item.id)) continue;
        const spec = { kind: widget.kind, w: widget.w, h: widget.h };
        if (
          !window.spike.grid.canPlace(
            next,
            spec,
            item.x,
            item.y,
            HOME_COLS,
            HOME_ROWS,
          )
        ) {
          continue;
        }
        next = [...next, { ...spec, id: item.id, x: item.x, y: item.y }];
      }
      homeLayout = next;
    } catch {
      // 存坏了就用默认的
    }
  }

  /** 首页换成新布局。from 给了的话，那个组件从 from 的位置滑到它的格子里 */
  function commitHome(
    next: Placed[],
    settle?: { id: string; from: DOMRect },
  ): void {
    const known = new Set(homeLayout.map((m) => m.id));
    homeLayout = next;
    saveHome();
    fillPane("home");
    const pane = panes.get("home");
    if (!pane) return;
    for (const m of next) {
      const el = pane.querySelector<HTMLElement>(`[data-id="${m.id}"]`);
      if (!el) continue;
      if (settle?.id === m.id) {
        const to = el.getBoundingClientRect();
        const dx = (settle.from.left - to.left) / homeScale;
        const dy = (settle.from.top - to.top) / homeScale;
        el.animate(
          [
            { transform: `translate(${dx}px, ${dy}px) scale(1.04)` },
            { transform: "none" },
          ],
          { duration: 300, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.1)" },
        );
      } else if (!known.has(m.id)) {
        // 新放进来的：弹出来
        el.animate(
          [
            { opacity: 0, transform: "scale(0.86)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: 280, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.1)" },
        );
      }
    }
  }

  /**
   * 进入、退出编辑。组件库是主进程开的一个单独的窗口；
   * notify 为假表示这次是主进程通知过来的（比如组件库窗口被关掉了），不用再告诉它。
   */
  function setHomeEditing(on: boolean, notify = true): void {
    if (on === homeEditing) return;
    homeEditing = on;
    if (notify) window.spike.setEditing(on);
    fillPane("home");
  }

  /**
   * 从组件库窗口拖过来的组件到了首页上。x、y 是鼠标在这个窗口里的位置，
   * 组件以鼠标为中心来对格子；能放就显示一个框，松手时放进去。
   */
  function onLibraryDrag(payload: unknown): void {
    if (!homeEditing || typeof payload !== "object" || payload === null) return;
    const { phase, kind, x, y } = payload as Record<string, unknown>;
    const widget = HOME_WIDGETS.find((w) => w.kind === kind);
    const pane = panes.get("home");
    const grid = pane?.querySelector<HTMLElement>(".home-grid");
    const drop = grid?.querySelector<HTMLElement>(".home-drop");
    if (!widget || !pane || !grid || !drop) return;
    const spec = { kind: widget.kind, w: widget.w, h: widget.h };
    const ops = window.spike.grid;
    // 在组件库里点了一下：放到第一个空位
    if (phase === "click") {
      const next = ops.addModule(homeLayout, spec, HOME_COLS, HOME_ROWS);
      if (next) commitHome(next);
      else flash(grid);
      return;
    }
    const paneRect = pane.getBoundingClientRect();
    const inside =
      typeof x === "number" &&
      typeof y === "number" &&
      x >= paneRect.left &&
      x <= paneRect.right &&
      y >= paneRect.top &&
      y <= paneRect.bottom;
    if (phase === "end" || !inside) {
      drop.hidden = true;
      return;
    }
    const gridRect = grid.getBoundingClientRect();
    const raw = ops.cellAt(
      ((x as number) - gridRect.left) / homeScale -
        (spec.w * STEP - 8) / 2 +
        22,
      ((y as number) - gridRect.top) / homeScale - (spec.h * STEP - 8) / 2 + 22,
    );
    const cell = {
      x: Math.min(Math.max(raw.x, 0), HOME_COLS - spec.w),
      y: Math.min(Math.max(raw.y, 0), HOME_ROWS - spec.h),
    };
    const valid = ops.canPlace(
      homeLayout,
      spec,
      cell.x,
      cell.y,
      HOME_COLS,
      HOME_ROWS,
    );
    if (phase === "drop") {
      drop.hidden = true;
      if (!valid) {
        flash(grid);
        return;
      }
      const next = ops.addModule(homeLayout, spec, HOME_COLS, HOME_ROWS, cell);
      if (next) commitHome(next);
      return;
    }
    if (drop.hidden) drop.style.transition = "none";
    else drop.style.removeProperty("transition");
    drop.hidden = false;
    drop.classList.toggle("bad", !valid);
    drop.style.width = `${spec.w * STEP - 8}px`;
    drop.style.height = `${spec.h * STEP - 8}px`;
    drop.style.transform = `translate(${cell.x * STEP}px, ${cell.y * STEP}px)`;
  }

  interface HomeDrag {
    source: { type: "move"; id: string } | { type: "add"; kind: string };
    spec: { kind: string; w: number; h: number };
    origin: HTMLElement;
    pointerId: number;
    ghost?: HTMLElement;
    /** 鼠标抓在影子的哪个位置（屏幕上的像素） */
    grabX: number;
    grabY: number;
    startX: number;
    startY: number;
    target?: Cell;
    valid: boolean;
    /** 鼠标是不是拖出了客户端窗口（可能是要放到灵动岛上） */
    outside: boolean;
  }
  let homeDrag: HomeDrag | undefined;
  const STEP = 52;

  function startHomeDrag(event: PointerEvent): void {
    // 组件库窗口里随时可以拖；客户端里要先进入编辑
    if ((!homeEditing && solo !== "library") || event.button !== 0) return;
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-action]")) return;
    const placed = event.target.closest<HTMLElement>(".pane-home [data-id]");
    const fromLibrary = event.target.closest<HTMLElement>(".lib-item");
    const origin = placed ?? fromLibrary;
    if (!origin) return;
    const kind = placed
      ? homeLayout.find((m) => m.id === placed.dataset.id)?.kind
      : fromLibrary?.dataset.kind;
    const widget = HOME_WIDGETS.find((w) => w.kind === kind);
    if (!widget) return;
    const rect = (
      placed ??
      origin.querySelector(".lib-stage") ??
      origin
    ).getBoundingClientRect();
    // 影子在屏幕上有多大：按首页现在的倍数来
    const width = (widget.w * STEP - 8) * homeScale;
    const height = (widget.h * STEP - 8) * homeScale;
    homeDrag = {
      source: placed
        ? { type: "move", id: placed.dataset.id ?? "" }
        : { type: "add", kind: widget.kind },
      spec: { kind: widget.kind, w: widget.w, h: widget.h },
      origin,
      pointerId: event.pointerId,
      // 抓在组件的什么比例位置，影子上也在同样的比例位置
      grabX: ((event.clientX - rect.left) / rect.width) * width,
      grabY: ((event.clientY - rect.top) / rect.height) * height,
      startX: event.clientX,
      startY: event.clientY,
      valid: false,
      outside: false,
    };
    event.preventDefault();
    // 捉住指针：鼠标拖出窗口之后还能继续收到位置（拖到灵动岛要用）
    try {
      root.setPointerCapture(event.pointerId);
    } catch {
      // 捉不住也不要紧，只是拖出窗口后收不到位置
    }
    window.addEventListener("pointermove", moveHomeDrag);
    window.addEventListener("pointerup", endHomeDrag);
    window.addEventListener("pointercancel", cancelHomeDrag);
  }

  function makeHomeGhost(d: HomeDrag): HTMLElement {
    const ghost = document.createElement("div");
    ghost.className = "home-ghost";
    // 组件库窗口里不画影子（影子在整屏那一层上），留一个空壳只为了标记「已经开始拖了」
    if (solo === "library") return ghost;
    ghost.style.gridTemplateColumns = `repeat(${d.spec.w}, 44px)`;
    ghost.style.width = `${d.spec.w * STEP - 8}px`;
    ghost.style.height = `${d.spec.h * STEP - 8}px`;
    ghost.style.setProperty("--s", String(homeScale));
    ghost.innerHTML = widgetHtml(d.spec.kind);
    app?.append(ghost);
    if (d.source.type === "move") d.origin.classList.add("lifted");
    return ghost;
  }

  function moveHomeDrag(event: PointerEvent): void {
    const d = homeDrag;
    const pane = panes.get("home");
    const grid = pane?.querySelector<HTMLElement>(".home-grid");
    if (!d) return;
    if (!d.ghost) {
      const far =
        Math.hypot(event.clientX - d.startX, event.clientY - d.startY) >= 4;
      if (!far) return;
      d.ghost = makeHomeGhost(d);
    }
    // 从组件库窗口往外拖：这个窗口里什么都不画，影子画在盖满整屏的那一层上，
    // 位置交给主进程，由它转给首页和灵动岛
    if (solo === "library") {
      d.outside = true;
      window.spike.islandDrag({
        phase: "move",
        kind: d.spec.kind,
        x: event.screenX,
        y: event.screenY,
        from: "library",
        overlay: true,
      });
      return;
    }
    const left = event.clientX - d.grabX;
    const top = event.clientY - d.grabY;
    d.ghost.style.transform = `translate(${left}px, ${top}px) scale(calc(var(--s) * 1.04))`;

    // 拖出了客户端窗口：把位置告诉主进程，由灵动岛那边显示能不能放
    const outside =
      event.clientX < 0 ||
      event.clientY < 0 ||
      event.clientX > window.innerWidth ||
      event.clientY > window.innerHeight;
    if (outside) {
      window.spike.islandDrag({
        phase: "move",
        kind: d.spec.kind,
        x: event.screenX,
        y: event.screenY,
        from: "home",
        overlay: true,
      });
    } else if (d.outside) {
      window.spike.islandDrag({
        phase: "end",
        kind: d.spec.kind,
        x: 0,
        y: 0,
        from: "home",
        overlay: true,
      });
    }
    d.outside = outside;

    const drop = grid?.querySelector<HTMLElement>(".home-drop");
    const paneRect = pane?.getBoundingClientRect();
    const inside =
      !outside &&
      grid !== undefined &&
      grid !== null &&
      paneRect !== undefined &&
      event.clientX >= paneRect.left &&
      event.clientX <= paneRect.right &&
      event.clientY >= paneRect.top &&
      event.clientY <= paneRect.bottom;
    if (!inside || !grid) {
      d.target = undefined;
      d.valid = false;
      if (drop) drop.hidden = true;
      // 把已经摆着的组件拖出首页就是拿掉
      d.ghost.classList.toggle("removing", d.source.type === "move");
      return;
    }
    d.ghost.classList.remove("removing");
    // 影子左上角那一格的中心落在哪一格，就对到哪一格；靠近边缘时自动贴边
    const gridRect = grid.getBoundingClientRect();
    const raw = window.spike.grid.cellAt(
      (left - gridRect.left) / homeScale + 22,
      (top - gridRect.top) / homeScale + 22,
    );
    const cell = {
      x: Math.min(Math.max(raw.x, 0), HOME_COLS - d.spec.w),
      y: Math.min(Math.max(raw.y, 0), HOME_ROWS - d.spec.h),
    };
    d.target = cell;
    d.valid = window.spike.grid.canPlace(
      homeLayout,
      d.spec,
      cell.x,
      cell.y,
      HOME_COLS,
      HOME_ROWS,
      d.source.type === "move" ? d.source.id : undefined,
    );
    if (drop) {
      // 第一次出现时直接到位，之后在格子之间滑过去
      if (drop.hidden) drop.style.transition = "none";
      else drop.style.removeProperty("transition");
      drop.hidden = false;
      drop.classList.toggle("bad", !d.valid);
      drop.style.width = `${d.spec.w * STEP - 8}px`;
      drop.style.height = `${d.spec.h * STEP - 8}px`;
      drop.style.transform = `translate(${cell.x * STEP}px, ${cell.y * STEP}px)`;
    }
  }

  function cleanupHomeDrag(): HomeDrag | undefined {
    const d = homeDrag;
    homeDrag = undefined;
    window.removeEventListener("pointermove", moveHomeDrag);
    window.removeEventListener("pointerup", endHomeDrag);
    window.removeEventListener("pointercancel", cancelHomeDrag);
    if (d && root.hasPointerCapture(d.pointerId)) {
      root.releasePointerCapture(d.pointerId);
    }
    d?.origin.classList.remove("lifted");
    const drop = root.querySelector<HTMLElement>(".home-drop");
    if (drop) drop.hidden = true;
    return d;
  }

  function cancelHomeDrag(): void {
    const d = cleanupHomeDrag();
    d?.ghost?.remove();
    if (d?.outside) {
      window.spike.islandDrag({
        phase: "end",
        kind: d.spec.kind,
        x: 0,
        y: 0,
        from: solo === "library" ? "library" : "home",
        overlay: true,
      });
    }
  }

  function endHomeDrag(event: PointerEvent): void {
    const d = cleanupHomeDrag();
    if (!d) return;
    const ops = window.spike.grid;
    const from = d.ghost?.getBoundingClientRect();
    d.ghost?.remove();
    // 没挪动：算点击。点组件库里的组件就放到首页的第一个空位
    if (!d.ghost || !from) {
      if (d.source.type !== "add") return;
      if (solo === "library") {
        window.spike.islandDrag({
          phase: "click",
          kind: d.spec.kind,
          x: 0,
          y: 0,
          from: "library",
        });
        return;
      }
      const next = ops.addModule(homeLayout, d.spec, HOME_COLS, HOME_ROWS);
      if (next) commitHome(next);
      else flash(d.origin);
      return;
    }
    // 在窗口外面松手：交给灵动岛，它那边能放就放
    if (d.outside) {
      window.spike.islandDrag({
        phase: "drop",
        kind: d.spec.kind,
        x: event.screenX,
        y: event.screenY,
        from: solo === "library" ? "library" : "home",
        overlay: true,
      });
      return;
    }
    if (!d.target) {
      if (d.source.type === "move") {
        commitHome(ops.removeModule(homeLayout, d.source.id));
      }
      return;
    }
    if (!d.valid) {
      flash(panes.get("home")?.querySelector(".home-grid"));
      return;
    }
    if (d.source.type === "move") {
      const next = ops.moveModule(
        homeLayout,
        d.source.id,
        d.target.x,
        d.target.y,
        HOME_COLS,
        HOME_ROWS,
      );
      if (next) commitHome(next, { id: d.source.id, from });
      return;
    }
    const next = ops.addModule(
      homeLayout,
      d.spec,
      HOME_COLS,
      HOME_ROWS,
      d.target,
    );
    const added = next?.find((m) => !homeLayout.some((old) => old.id === m.id));
    if (next && added) commitHome(next, { id: added.id, from });
  }

  root.addEventListener("pointerdown", startHomeDrag);

  /**
   * 换首页的摆法。每一块先记下原来的位置，换完之后从原位置滑到新位置——
   * 只用 transform，不动尺寸。
   */
  function nextScene(): void {
    const pane = panes.get("home");
    if (!pane) return;
    const before = new Map<string, DOMRect>();
    for (const el of pane.querySelectorAll<HTMLElement>("[data-key]")) {
      before.set(el.dataset.key ?? "", el.getBoundingClientRect());
    }
    scene += 1;
    homeLayout = sceneLayout(scene);
    saveHome();
    fillPane("home");
    for (const el of pane.querySelectorAll<HTMLElement>("[data-key]")) {
      const from = before.get(el.dataset.key ?? "");
      if (!from) continue;
      const to = el.getBoundingClientRect();
      // 量出来的是放大缩小之后的距离，写回去的位移要换算回没缩放时的尺寸
      const dx = (from.left - to.left) / homeScale;
      const dy = (from.top - to.top) / homeScale;
      if (dx === 0 && dy === 0) continue;
      el.animate(
        [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
        { duration: 620, easing: "cubic-bezier(0.2, 0.9, 0.25, 1.04)" },
      );
    }
    pane
      .querySelector(".home-head")
      ?.animate([{ opacity: 0.2 }, { opacity: 1 }], {
        duration: 420,
        easing: "ease-out",
      });
  }

  /** 主进程回来的才是准的：收下并重画 */
  function accept(next: ClientModel): void {
    const first = model === undefined;
    model = next;
    if (first) {
      if (solo) bootSolo(solo);
      else boot(next);
      return;
    }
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

    // 点设置外面的暗处就关掉
    if (event.target === settingsLayer) {
      closeSettings();
      return;
    }
    const setTab = event.target.closest<HTMLElement>("[data-set-tab]");
    if (setTab) {
      const next = setTab.dataset.setTab ?? "general";
      if (next === settingsTab) return;
      settingsTab = next;
      renderSettings(true);
      return;
    }
    const menuPick = event.target.closest<HTMLElement>("[data-menu-mode]");
    if (menuPick) {
      const next = MENU_MODES.find((m) => m === menuPick.dataset.menuMode);
      if (next) setMenuMode(next);
      return;
    }
    const libTab = event.target.closest<HTMLElement>("[data-lib-group]");
    if (libTab) {
      libGroup = libTab.dataset.libGroup ?? "全部";
      fillPane("library");
      return;
    }
    const opener = event.target.closest<HTMLElement>("[data-open]");
    if (opener) {
      openPanel(opener.dataset.open ?? "");
      return;
    }
    const themePick = event.target.closest<HTMLElement>("[data-theme-pick]");
    if (themePick) {
      const id = themePick.dataset.themePick ?? "";
      if (id === model.settings.theme) return;
      model.settings.theme = id;
      applyTheme();
      renderSettings();
      window.spike.setSettings({ theme: id });
      return;
    }
    const ctScheme = event.target.closest<HTMLElement>("[data-ct-scheme]");
    if (ctScheme) {
      const scheme = ctScheme.dataset.ctScheme === "light" ? "light" : "dark";
      model.settings.custom.scheme = scheme;
      applyTheme();
      renderSettings();
      window.spike.setSettings({ custom: model.settings.custom });
      return;
    }
    // 设置里占位的开关：只在页面上拨动
    const demo = event.target.closest<HTMLElement>(".sw[data-demo]");
    if (demo) {
      const on = demo.classList.toggle("on");
      demo.setAttribute("aria-checked", String(on));
      return;
    }
    // 首页上的开关：只在页面上亮灭，占位用，不接任何功能
    const toggle = event.target.closest<HTMLElement>(".t-toggle");
    if (toggle && !homeEditing && !toggle.closest(".lib-item")) {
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
    if (name === "settings") {
      openSettings();
      return;
    }
    if (name === "settings-close") {
      closeSettings();
      return;
    }
    if (name === "dock-back") {
      if (solo) window.spike.dockPanel(solo);
      return;
    }
    if (name === "menu-toggle") {
      cycleMenu();
      return;
    }
    if (name === "home-edit") {
      // 组件库窗口里的「摆好了」：告诉主进程退出编辑，它会关掉这个窗口
      if (solo) window.spike.setEditing(false);
      else setHomeEditing(!homeEditing);
      return;
    }
    if (name === "home-del") {
      commitHome(
        window.spike.grid.removeModule(homeLayout, action?.dataset.id ?? ""),
      );
      return;
    }
    if (name === "scene") {
      nextScene();
      return;
    }
    if (name === "reset-dock") {
      if (dock) defaultDock(dock);
      menuMode = "full";
      if (app) app.dataset.menu = "full";
      localStorage.setItem(MENU_KEY, "full");
      dock?.getPanel("menu")?.group.api.setConstraints(fullConstraints());
      renderSettings();
      playEnter();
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
    // 组件库的搜索：按名字筛，整类都没有的话那一类的标题也藏起来
    if (event.target.id === "lib-search") {
      const query = event.target.value.trim().toLowerCase();
      let shown = 0;
      for (const sec of root.querySelectorAll<HTMLElement>(".lib-sec")) {
        let any = false;
        for (const item of sec.querySelectorAll<HTMLElement>(".lib-item")) {
          const name = item.querySelector(".lib-name")?.textContent ?? "";
          const hit = name.toLowerCase().includes(query);
          item.hidden = !hit;
          if (hit) any = true;
        }
        sec.hidden = !any;
        if (any) shown += 1;
      }
      const empty = root.querySelector<HTMLElement>(".lib-empty");
      if (empty) empty.hidden = shown > 0;
      return;
    }
    // 搜索只筛当前这一页：不重画，免得输入框丢焦点
    if (event.target.id === "set-search") {
      const query = event.target.value.trim().toLowerCase();
      let shown = 0;
      for (const row of root.querySelectorAll<HTMLElement>(
        ".set-body .set-row",
      )) {
        const hit = (row.textContent ?? "").toLowerCase().includes(query);
        row.hidden = !hit;
        if (hit) shown += 1;
      }
      const empty = root.querySelector<HTMLElement>(".set-empty");
      if (empty) empty.hidden = shown > 0;
      return;
    }
    // 自定义主题：拖着调的时候界面立刻跟着变，不重画设置，免得控件丢焦点
    const ctKey = { "ct-accent": "accent", "ct-bg": "bg", "ct-panel": "panel" }[
      event.target.id
    ] as "accent" | "bg" | "panel" | undefined;
    if (ctKey || event.target.id === "ct-radius") {
      const custom = model.settings.custom;
      if (ctKey) {
        custom[ctKey] = event.target.value;
        event.target.parentElement?.style.setProperty(
          "background",
          event.target.value,
        );
      } else {
        custom.radius = Number(event.target.value);
        const out = document.getElementById("ct-radius-out");
        if (out) out.textContent = event.target.value;
      }
      applyTheme();
      window.spike.setSettings({ custom });
      return;
    }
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

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSettings();
  });

  // 主进程通知：编辑结束了（比如组件库窗口被关掉）
  window.spike.on("home:editing", (on) => setHomeEditing(on === true, false));
  window.spike.on("home:drag", onLibraryDrag);

  // 置顶的小窗口关掉了：把那个面板放回客户端里
  window.spike.on("panel:docked", (id) => {
    if (typeof id === "string") openPanel(id);
  });

  window.spike.model().then(accept);
})();
