/**
 * 模块首页：客户端打开后的第一屏。
 *
 * 这里的内容全是占位的假数据，只为了看版面、质感和动效——
 * 具体做哪些模块、每个模块里放什么还没定。
 *
 * 整页直接分成格子（16 列 × 10 行，问候那一块也占格子），按 1×1 = 44、间距 8 来排；
 * 排好之后整页随面板的大小等比放大缩小（见 client.ts 的 fitHome），所以格子实际多大由面板决定。
 */

interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}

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
    { icon: "mail", title: "回复供应商的报价邮件", meta: "助理起草 · 邮件" },
    { icon: "calendar", title: "把周会挪到周四下午三点", meta: "助理 · 日历" },
    { icon: "pr", title: "合并「登录页报错文案」", meta: "agent 提的 PR" },
  ];
  const rows = items
    .map(
      (it) => `<div class="row">
        <span class="row-icon">${iconByName(it.icon)}</span>
        <span class="row-text"><b>${it.title}</b><small>${it.meta}</small></span>
        <span class="row-acts">${iconButton("check", "同意", "noop")}${iconButton("close", "不同意", "noop")}</span>
      </div>`,
    )
    .join("");
  return tile(
    "t-approve",
    area,
    i,
    tileHead("check", "等你点头", String(items.length)) + rows,
  );
}

function agentsTile(area: Area, i: number): string {
  const runs = [
    { title: "改登录页的报错文案", meta: "claude · 第 3 步，共 5 步", at: 0.6 },
    { title: "查支付回调偶发超时", meta: "codex · 在读日志", at: 0.25 },
  ];
  const rows = runs
    .map(
      (r) => `<div class="run">
        <i class="pulse-dot"></i>
        <span class="row-text"><b>${r.title}</b><small>${r.meta}</small></span>
        <span class="meter"><i style="transform:scaleX(${r.at})"></i></span>
      </div>`,
    )
    .join("");
  return tile("t-agents", area, i, tileHead("spark", "正在进行") + rows);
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
      title: "登录页的报错文案看不懂",
      meta: "web#128 · 小林提的",
    },
    { state: "doing", title: "支付回调偶发超时", meta: "api#342 · agent 在查" },
    { state: "wait", title: "导出报表缺一列", meta: "web#131 · 在等你答复" },
    { state: "open", title: "升级构建工具", meta: "infra#57 · 阿哲提的" },
  ];
  const rows = issues
    .map(
      (it) => `<div class="iss">
        <i class="iss-dot ${it.state}"></i>
        <span class="row-text"><b>${it.title}</b><small>${it.meta}</small></span>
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
    { name: "林", cls: "c1" },
    { name: "哲", cls: "c2" },
    { name: "M", cls: "c3" },
    { name: "安", cls: "c4 away" },
    { name: "周", cls: "off" },
  ];
  const avatars = peers
    .map((p) => `<span class="av ${p.cls}">${p.name}</span>`)
    .join("");
  return tile(
    "t-peers",
    area,
    i,
    `${tileHead("users", "同事")}<div class="avatars">${avatars}<small>3 人在线</small></div>`,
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
    `${iconByName(iconName)}<b>${count}</b><small>${label}</small>`,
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
  return `<button type="button" class="tile t-toggle${on ? " on" : ""}" data-key="toggle-${iconName}" style="${gridArea(area)};--w:1;--h:1;--i:${i}" title="${label}" aria-label="${label}" aria-pressed="${on}">${iconByName(iconName)}</button>`;
}

type Spot = [x: number, y: number];

/**
 * 首页的几种摆法。正式的设想是 AI 根据主人当下在做什么，自己决定首页放哪些模块、
 * 怎么摆；这里用三套写死的摆法来模拟，点首页右上角那一条就换下一套。
 */
interface HomeScene {
  label: string;
  note: string;
  approve: Spot;
  agents: Spot;
  today: Spot;
  issues: Spot;
  peers: Spot;
  pills: Spot;
  quota: Spot;
  toggles: Spot;
}

const HOME_SCENES: HomeScene[] = [
  {
    label: "你在处理待办",
    note: "有 <b>3</b> 件事等你点头，我把它们放在了最前面。",
    approve: [0, 0],
    peers: [0, 5],
    toggles: [0, 7],
    agents: [6, 0],
    issues: [6, 3],
    today: [12, 0],
    pills: [12, 5],
    quota: [12, 6],
  },
  {
    label: "你在专心干活",
    note: "<b>2</b> 个 agent 正在干活，进度和任务排到了前面。",
    agents: [0, 0],
    issues: [0, 3],
    approve: [6, 0],
    peers: [6, 5],
    toggles: [6, 7],
    today: [12, 0],
    pills: [12, 5],
    quota: [12, 6],
  },
  {
    label: "马上要开会",
    note: "<b>10:30</b> 有周会，日程和同事排到了前面。",
    today: [0, 0],
    pills: [0, 5],
    quota: [0, 6],
    peers: [4, 0],
    approve: [4, 2],
    toggles: [4, 7],
    agents: [10, 0],
    issues: [10, 3],
  },
];

// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function homePage(sceneIndex = 0): string {
  const scene =
    HOME_SCENES[sceneIndex % HOME_SCENES.length] ??
    (HOME_SCENES[0] as HomeScene);
  // 最上面两行留给问候那一块，别的模块整体往下挪两行
  const HEAD_ROWS = 2;
  const at = ([x, y]: Spot, w: number, h: number): Area => ({
    x,
    y: y + HEAD_ROWS,
    w,
    h,
  });
  const now = new Date();
  const hour = now.getHours();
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
  const [tx, ty] = scene.toggles;
  const [px, py] = scene.pills;
  const toggles = [
    { icon: "moon", label: "勿扰", on: false },
    { icon: "spark", label: "助理", on: true },
    { icon: "awake", label: "保持在线", on: true },
    { icon: "eye", label: "只看不动", on: false },
    { icon: "bell", label: "通知", on: true },
    { icon: "calendar", label: "日历", on: false },
  ]
    .map((t, n) =>
      toggleTile(
        { x: tx + n, y: ty + HEAD_ROWS, w: 1, h: 1 },
        7 + n,
        t.icon,
        t.label,
        t.on,
      ),
    )
    .join("");

  return `
    <div class="home">
      <div class="home-grid">
        <header class="home-head" style="${gridArea({ x: 0, y: 0, w: 16, h: HEAD_ROWS })}">
          <div>
            <h1>${hello}</h1>
            <p>${scene.note}</p>
          </div>
          <button type="button" class="scene" data-action="scene" title="演示：点一下，模拟 AI 换一种首页">${iconByName("spark")}<span>${scene.label}</span></button>
        </header>
        ${approveTile(at(scene.approve, 6, 5), 0)}
        ${agentsTile(at(scene.agents, 6, 3), 1)}
        ${todayTile(at(scene.today, 4, 5), 2, now)}
        ${issuesTile(at(scene.issues, 6, 5), 3)}
        ${peersTile(at(scene.peers, 6, 2), 4)}
        ${pillTile({ x: px, y: py + HEAD_ROWS, w: 2, h: 1 }, 5, "pr", "2", "待审")}
        ${pillTile({ x: px + 2, y: py + HEAD_ROWS, w: 2, h: 1 }, 5, "mail", "5", "未读")}
        ${quotaTile(at(scene.quota, 4, 2), 6)}
        ${toggles}
      </div>
    </div>`;
}
