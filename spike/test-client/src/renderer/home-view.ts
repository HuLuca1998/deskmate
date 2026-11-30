/**
 * 模块首页：客户端打开后的第一屏。
 *
 * 这里的内容全是占位的假数据，只为了看版面、质感和动效——
 * 具体做哪些模块、每个模块里放什么还没定。
 *
 * 整页直接分成格子（21 列 × 13 行，问候那一块也占格子），按 1×1 = 44、间距 8 来排；
 * 排好之后整页随面板的大小等比放大缩小（见 client.ts 的 fitHome），所以格子实际多大由面板决定。
 */

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 哪些首页组件也支持直接拖到灵动岛上（与主进程 ISLAND_KIND 对齐） */
const ISLAND_COMPAT = new Set([
  "t-moon",
  "t-spark",
  "t-bell",
  "t-calendar",
  "t-eye",
  "pr",
  "mail",
  "agents",
  "approve",
]);

/** 入场时一块接一块地出现，i 是出场顺序；key 用来在换场景时认出「同一块」 */
function tile(
  cls: string,
  area: Area,
  i: number,
  inner: string,
  key = cls,
): string {
  return `<section class="tile ${cls}" data-key="${key}" style="${gridArea(area)};--w:${area.w};--h:${area.h};--i:${i}">${inner}</section>`;
}

function tileHead(iconName: string, title: string, count = ""): string {
  const chip = count ? `<b class="chip">${count}</b>` : "";
  return `<header class="tile-head">${iconByName(iconName)}<span>${title}</span>${chip}</header>`;
}

function approveTile(area: Area, i: number): string {
  const items = [
    {
      id: "a1",
      icon: "mail",
      title: "回复供应商的报价邮件",
      meta: "助理起草 · 邮件",
    },
    {
      id: "a2",
      icon: "calendar",
      title: "把周会挪到周四下午三点",
      meta: "助理 · 日历",
    },
    {
      id: "a3",
      icon: "pr",
      title: "合并「登录页报错文案」",
      meta: "agent 提的 PR",
    },
  ];
  const rows = items
    .map(
      (it) => `<div class="row" data-approve-row="${it.id}">
        <span class="row-icon">${iconByName(it.icon)}</span>
        <span class="row-text"><b>${it.title}</b><small>${it.meta}</small></span>
        <span class="row-acts">${iconButton("check", "同意", "approve-yes")}${iconButton("close", "不同意", "approve-no")}</span>
      </div>`,
    )
    .join("");
  const done = `<div class="approve-done" hidden>
    <span>都处理完了</span>
    ${iconButton("reset", "恢复演示条目", "approve-reset")}
  </div>`;
  return tile(
    "t-approve",
    area,
    i,
    `${tileHead("check", "等你点头", String(items.length))}<div class="approve-list">${rows}</div>${done}`,
  );
}

function agentsTile(area: Area, i: number): string {
  const runs = [
    {
      title: "改登录页的报错文案",
      meta: "claude · 第 3 步，共 5 步",
      at: 0.6,
    },
    { title: "查支付回调偶发超时", meta: "codex · 在读日志", at: 0.25 },
  ];
  const rows = runs
    .map(
      (r) => `<div class="run">
        <i class="pulse-dot"></i>
        <span class="row-text"><b>${r.title}</b><small>${r.meta}</small></span>
        <span class="run-stat">
          <span class="meter"><i style="transform:scaleX(${r.at})"></i></span>
          <em class="mono-num">${Math.round(r.at * 100)}%</em>
        </span>
      </div>`,
    )
    .join("");
  return tile(
    "t-agents",
    area,
    i,
    tileHead("spark", "正在进行", String(runs.length)) + rows,
  );
}

function todayTile(area: Area, i: number, now: Date): string {
  const week = "日一二三四五六".charAt(now.getDay());
  const events = [
    { time: "10:30", title: "周会", tone: "a" },
    { time: "14:00", title: "和供应商通话", tone: "b" },
    { time: "16:30", title: "代码评审", tone: "c" },
  ];
  const rows = events
    .map(
      (e) =>
        `<div class="ev tone-${e.tone}"><time>${e.time}</time><span>${e.title}</span></div>`,
    )
    .join("");
  return tile(
    "t-today",
    area,
    i,
    `${tileHead("calendar", "今天")}
    <div class="day"><b>${now.getDate()}</b><span>周${week}<small>${now.getMonth() + 1} 月</small></span></div>
    ${rows}`,
  );
}

function issuesTile(area: Area, i: number): string {
  const issues = [
    {
      state: "open",
      id: "web#128",
      title: "登录页的报错文案看不懂",
      meta: "小林提的",
    },
    {
      state: "doing",
      id: "api#342",
      title: "支付回调偶发超时",
      meta: "agent 在查",
    },
    {
      state: "wait",
      id: "web#131",
      title: "导出报表缺一列",
      meta: "在等你答复",
    },
    {
      state: "open",
      id: "infra#57",
      title: "升级构建工具",
      meta: "阿哲提的",
    },
  ];
  const rows = issues
    .map(
      (it) => `<div class="iss">
        <i class="iss-dot ${it.state}"></i>
        <span class="row-text"><b>${it.title}</b><small><code class="iss-id">${it.id}</code> · ${it.meta}</small></span>
      </div>`,
    )
    .join("");
  return tile(
    "t-issues",
    area,
    i,
    tileHead("issue", "指派给我", String(issues.length)) + rows,
  );
}

function peersTile(area: Area, i: number): string {
  const peers = [
    { name: "林", tip: "小林 · 在线", cls: "c1" },
    { name: "哲", tip: "阿哲 · 在线", cls: "c2" },
    { name: "M", tip: "Mia · 在线", cls: "c3" },
    { name: "安", tip: "小安 · 忙碌", cls: "c4 away" },
    { name: "周", tip: "老周 · 离线", cls: "off" },
  ];
  const avatars = peers
    .map((p) => `<span class="av ${p.cls}" title="${p.tip}">${p.name}</span>`)
    .join("");
  return tile(
    "t-peers",
    area,
    i,
    `${tileHead("users", "同事")}<div class="avatars">${avatars}<small class="peers-online"><i></i>3 人在线</small></div>`,
  );
}

function quotaTile(area: Area, i: number): string {
  const rows = [
    { name: "claude", at: 0.62 },
    { name: "codex", at: 0.28 },
  ]
    .map(
      (q) =>
        `<div class="q"><span>${q.name}</span><span class="meter"><i style="transform:scaleX(${q.at})"></i></span><b>${Math.round(q.at * 100)}%</b></div>`,
    )
    .join("");
  return tile("t-quota", area, i, tileHead("gauge", "今日额度") + rows);
}

function pillTile(
  area: Area,
  i: number,
  iconName: string,
  count: string,
  label: string,
): string {
  return tile(
    "t-pill",
    area,
    i,
    `<span class="pill-ico">${iconByName(iconName)}</span><b>${count}</b><small>${label}</small>`,
    `pill-${iconName}`,
  );
}

function toggleTile(
  area: Area,
  i: number,
  iconName: string,
  label: string,
  on: boolean,
): string {
  return `<div role="button" tabindex="0" class="tile t-toggle${on ? " on" : ""}" data-key="toggle-${iconName}" style="${gridArea(area)};--w:1;--h:1;--i:${i}" title="${label}" aria-label="${label}" aria-pressed="${on}">${iconByName(iconName)}</div>`;
}

type Spot = [x: number, y: number];

/** 首页的格数。排版按 1×1 = 44、间距 8 来排，实际多大由面板决定（等比缩放） */
const HOME_COLS = 21;
const HOME_ROWS = 13;
/** 格数比默认摆法用到的 16×10 多三成（用户定的）。默认摆法往里收一点，四周空出来的格子留给用户自己加组件 */
const HOME_INSET: Spot = [2, 1];

/** 问候那一块里的第二行字，跟着当前的场景变 */
let homeNote = "";

function helloTile(area: Area, i: number): string {
  const hour = new Date().getHours();
  const hello =
    hour < 5
      ? "夜深了"
      : hour < 11
        ? "早上好"
        : hour < 13
          ? "中午好"
          : hour < 18
            ? "下午好"
            : "晚上好";
  return `<header class="tile home-head" data-key="hello" style="${gridArea(area)};--i:${i}"><div><h1>${hello}</h1><p>${homeNote}</p></div></header>`;
}

/** 组件库里的一个组件：叫什么、归哪一类、占几格、怎么画 */
interface HomeWidget {
  kind: string;
  label: string;
  group: string;
  w: number;
  h: number;
  render(area: Area, i: number): string;
}

/**
 * 组件库。正式的设想是这张表由各个插件提供；这里是写死的占位组件。
 * 同一个库既能往首页放，也能往灵动岛放（灵动岛上只收其中一部分，见主进程里的对照表）。
 */
const HOME_WIDGETS: HomeWidget[] = [
  {
    kind: "hello",
    label: "问候",
    group: "助理",
    w: 16,
    h: 2,
    render: helloTile,
  },
  {
    kind: "approve",
    label: "等你点头",
    group: "助理",
    w: 6,
    h: 5,
    render: approveTile,
  },
  {
    kind: "agents",
    label: "正在进行",
    group: "Agent",
    w: 6,
    h: 3,
    render: agentsTile,
  },
  {
    kind: "quota",
    label: "今日额度",
    group: "Agent",
    w: 4,
    h: 2,
    render: quotaTile,
  },
  {
    kind: "issues",
    label: "指派给我",
    group: "任务",
    w: 6,
    h: 5,
    render: issuesTile,
  },
  {
    kind: "pr",
    label: "待审的 PR",
    group: "任务",
    w: 2,
    h: 1,
    render: (a, i) => pillTile(a, i, "pr", "2", "待审"),
  },
  {
    kind: "today",
    label: "今天",
    group: "日程",
    w: 4,
    h: 5,
    render: (a, i) => todayTile(a, i, new Date()),
  },
  {
    kind: "mail",
    label: "未读邮件",
    group: "日程",
    w: 2,
    h: 1,
    render: (a, i) => pillTile(a, i, "mail", "5", "未读"),
  },
  {
    kind: "peers",
    label: "同事",
    group: "同事",
    w: 6,
    h: 2,
    render: peersTile,
  },
  ...[
    { icon: "moon", label: "勿扰", on: false },
    { icon: "spark", label: "助理", on: true },
    { icon: "awake", label: "保持在线", on: true },
    { icon: "eye", label: "只看不动", on: false },
    { icon: "bell", label: "通知", on: true },
    { icon: "calendar", label: "日历", on: false },
  ].map(
    (t): HomeWidget => ({
      kind: `t-${t.icon}`,
      label: t.label,
      group: "开关",
      w: 1,
      h: 1,
      render: (a, i) => toggleTile(a, i, t.icon, t.label, t.on),
    }),
  ),
];

const HOME_TOGGLES = ["moon", "spark", "awake", "eye", "bell", "calendar"];

/**
 * 首页的几种摆法。正式的设想是 AI 根据主人当下在做什么，自己决定首页放哪些组件、
 * 怎么摆；这里用三套写死的摆法来模拟，点首页右上角那一条就换下一套。
 */
interface HomeScene {
  label: string;
  note: string;
  /** 这个场景下 AI 最想突出的主角组件种类 */
  focus: string;
  spots: Record<string, Spot>;
}

const HOME_SCENES: HomeScene[] = [
  {
    label: "你在处理待办",
    note: "有 <b>3</b> 件事等你点头，我把它们放在了最前面。",
    focus: "approve",
    spots: {
      hello: [0, 0],
      approve: [0, 2],
      peers: [0, 7],
      toggles: [0, 9],
      agents: [6, 2],
      issues: [6, 5],
      today: [12, 2],
      pills: [12, 7],
      quota: [12, 8],
    },
  },
  {
    label: "你在专心干活",
    note: "<b>2</b> 个 agent 正在干活，进度和任务排到了前面。",
    focus: "agents",
    spots: {
      hello: [0, 0],
      agents: [0, 2],
      issues: [0, 5],
      approve: [6, 2],
      peers: [6, 7],
      toggles: [6, 9],
      today: [12, 2],
      pills: [12, 7],
      quota: [12, 8],
    },
  },
  {
    label: "马上要开会",
    note: "<b>10:30</b> 有周会，日程和同事排到了前面。",
    focus: "today",
    spots: {
      hello: [0, 0],
      today: [0, 2],
      pills: [0, 7],
      quota: [0, 8],
      peers: [4, 2],
      approve: [4, 4],
      toggles: [4, 9],
      agents: [10, 2],
      issues: [10, 5],
    },
  },
];

function homeScene(index: number): HomeScene {
  return (
    HOME_SCENES[index % HOME_SCENES.length] ?? (HOME_SCENES[0] as HomeScene)
  );
}

/** 某一套摆法对应的布局：每个组件放在哪一格 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function sceneLayout(index: number): Placed[] {
  const { spots } = homeScene(index);
  const layout: Placed[] = [];
  const put = (kind: string, x: number, y: number) => {
    const widget = HOME_WIDGETS.find((w) => w.kind === kind);
    if (!widget) return;
    layout.push({
      id: kind,
      kind,
      w: widget.w,
      h: widget.h,
      x: x + HOME_INSET[0],
      y: y + HOME_INSET[1],
    });
  };
  for (const [name, [x, y]] of Object.entries(spots)) {
    if (name === "toggles") {
      HOME_TOGGLES.forEach((icon, n) => {
        put(`t-${icon}`, x + n, y);
      });
    } else if (name === "pills") {
      put("pr", x, y);
      put("mail", x + 2, y);
    } else {
      put(name, x, y);
    }
  }
  return layout;
}

/** 画一个组件，不带位置：组件库的小样和拖动时跟着鼠标的影子用 */
function widgetHtml(kind: string): string {
  const widget = HOME_WIDGETS.find((w) => w.kind === kind);
  return widget
    ? widget.render({ x: 0, y: 0, w: widget.w, h: widget.h }, 0)
    : "";
}

/** 编辑态空着的格子 HTML（单独拆出，方便进出编辑时原地增删而不重建组件 DOM） */
function homeSlotsHtml(layout: Placed[]): string {
  const taken = (x: number, y: number) =>
    layout.some((m) => x >= m.x && x < m.x + m.w && y >= m.y && y < m.y + m.h);
  const slots: string[] = [];
  for (let y = 0; y < HOME_ROWS; y++) {
    for (let x = 0; x < HOME_COLS; x++) {
      if (!taken(x, y)) {
        slots.push(
          `<i class="home-slot" style="${gridArea({ x, y, w: 1, h: 1 })}"></i>`,
        );
      }
    }
  }
  return slots.join("");
}

/** 组件在编辑态的角标控件：左上角拿掉，右上角钉住（AI 换场景时不动） */
function homeTileControls(m: Placed, label: string, pinned: boolean): string {
  const del = `<button type="button" class="tile-del" data-action="home-del" data-id="${m.id}" title="拿掉" aria-label="拿掉 ${label}">${iconByName("minus")}</button>`;
  // 1×1 开关太小，只留删除，不挤两个按钮；其余组件都可以钉住
  if (m.w === 1 && m.h === 1) return del;
  const pinLabel = pinned
    ? `取消钉住 ${label}`
    : `钉住 ${label}（AI 换场景时不动）`;
  const pin = `<button type="button" class="tile-pin${pinned ? " on" : ""}" data-action="home-pin" data-id="${m.id}" title="${pinLabel}" aria-label="${pinLabel}" aria-pressed="${pinned}">${iconByName(pinned ? "pinSolid" : "pin")}</button>`;
  return del + pin;
}

/**
 * 首页。editing 为真时是编辑状态：空着的格子画成虚线框，每个组件左上角多一个删除、
 * 右上角可钉住（用户钉住的组件 AI 不动，product.md 第 39 条）。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function homePage(
  layout: Placed[],
  sceneIndex = 0,
  editing = false,
  pinnedIds: ReadonlySet<string> = new Set(),
): string {
  const scene = homeScene(sceneIndex);
  homeNote = scene.note;
  const tiles = layout
    .map((m, i) => {
      const widget = HOME_WIDGETS.find((w) => w.kind === m.kind);
      if (!widget) return "";
      const isFocus = m.kind === scene.focus;
      const isPinned = pinnedIds.has(m.id);
      let html = widget
        .render(m, i)
        .replace(/data-key="[^"]*"/, `data-key="${m.id}" data-id="${m.id}"`);
      if (isFocus || isPinned) {
        const extra = `${isFocus ? " is-focus" : ""}${isPinned ? " is-pinned" : ""}`;
        html = html.replace('class="tile ', `class="tile${extra} `);
      }
      const end = html.lastIndexOf("</");
      let badge = "";
      if (editing) {
        badge = homeTileControls(m, widget.label, isPinned);
      } else if (isPinned && !(m.w === 1 && m.h === 1)) {
        badge = `<i class="tile-pin-mark" title="已钉住：AI 换场景时不动">${iconByName("pinSolid")}</i>`;
      }
      if (badge) html = `${html.slice(0, end)}${badge}${html.slice(end)}`;
      return html;
    })
    .join("");
  const edit = editing
    ? iconButton("check", "摆好了（Esc）", "home-edit")
    : iconButton("edit", "编辑首页：摆组件、钉住、从组件库添加", "home-edit");
  const idx = (sceneIndex % HOME_SCENES.length) + 1;
  return `
    <div class="home-tools${editing ? " editing" : ""}">
      <button type="button" class="scene" data-action="scene" title="演示：点一下，模拟 AI 根据工作状态重排首页（钉住的组件不动）">
        <i class="scene-dot"></i>
        ${iconByName("spark")}
        <span class="scene-label">${scene.label}</span>
        <small class="scene-step">${idx}/${HOME_SCENES.length}</small>
      </button>
      ${edit}
    </div>
    <div class="home">
      <div class="home-grid${editing ? " editing" : ""}">
        ${editing ? homeSlotsHtml(layout) : ""}
        ${tiles}
        <div class="home-drop" hidden></div>
      </div>
    </div>`;
}

/**
 * 组件库面板（版式参照 macOS 控制中心的「编辑控制」）：左边搜索和分类，
 * 右边按分类排着每个组件的小样，用标准 transform 缩放保清晰，并标出哪些支持灵动岛。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function libraryPage(group: string): string {
  const groups = [...new Set(HOME_WIDGETS.map((w) => w.group))];
  const navItems = ["全部", "灵动岛", ...groups];
  const nav = navItems
    .map((g) => {
      const ico = g === "灵动岛" ? iconByName("island") : "";
      return `<button type="button" class="menu-item${g === group ? " active" : ""}" data-lib-group="${g}">${ico}<span>${g}</span></button>`;
    })
    .join("");
  const cell = 44;
  const gap = 8;
  const islandOnly = group === "灵动岛";
  const sections = groups
    .filter((g) => group === "全部" || islandOnly || g === group)
    .map((g) => {
      const list = HOME_WIDGETS.filter(
        (w) => w.group === g && (!islandOnly || ISLAND_COMPAT.has(w.kind)),
      );
      if (list.length === 0) return "";
      const items = list
        .map((w) => {
          const width = w.w * cell + (w.w - 1) * gap;
          const height = w.h * cell + (w.h - 1) * gap;
          const scale = Math.min(0.48, 224 / width);
          const sw = Math.round(width * scale);
          const sh = Math.round(height * scale);
          const onIsland = ISLAND_COMPAT.has(w.kind);
          const islandBadge = onIsland
            ? `<i class="lib-island-tag" title="支持拖到灵动岛">${iconByName("island")}</i>`
            : "";
          return `<div class="lib-item" data-kind="${w.kind}" data-island="${onIsland ? "1" : "0"}" title="${onIsland ? "拖到首页或屏幕顶上的灵动岛；点一下放到首页" : "拖到首页；点一下放到首页的第一个空位"}">
            <div class="lib-card">
              <div class="lib-preview" style="width:${sw}px;height:${sh}px">
                <div class="lib-stage" style="grid-template-columns:repeat(${w.w}, ${cell}px);width:${width}px;height:${height}px;transform:scale(${scale.toFixed(4)})">${widgetHtml(w.kind)}</div>
              </div>
            </div>
            <span class="lib-name">${w.label}<small>${w.w}×${w.h}</small>${islandBadge}</span>
          </div>`;
        })
        .join("");
      return `<section class="lib-sec"><h3>${g}</h3><div class="lib-items">${items}</div></section>`;
    })
    .join("");
  return `
    <div class="lib-main">
      <nav class="lib-nav">
        <label class="set-search">${iconByName("search")}<input type="text" id="lib-search" placeholder="搜索组件" aria-label="搜索组件" /></label>
        ${nav}
      </nav>
      <div class="lib-body">${sections}<p class="lib-empty" hidden>没有找到。</p></div>
    </div>
    <footer class="lib-foot"><span>带 ${iconByName("island")} 的组件也可直接拖到灵动岛；点一下放到首页</span></footer>`;
}
