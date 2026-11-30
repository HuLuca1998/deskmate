/**
 * 停靠布局里除首页、布局、外观之外的几个面板：菜单、会话、任务。
 * 会话和任务的内容是占位的假数据，只为了看面板摆在一起的样子。
 */

interface DockPanelMeta {
  id: string;
  title: string;
  icon: string;
}

/** 整个 app 的全部面板。菜单也是其中一个，可以和别的面板一样拖到别处 */
const DOCK_PANELS: DockPanelMeta[] = [
  { id: "menu", title: "菜单", icon: "list" },
  { id: "home", title: "首页", icon: "home" },
  { id: "chat", title: "会话", icon: "chat" },
  { id: "tasks", title: "任务", icon: "issue" },
  { id: "layout", title: "布局", icon: "grid" },
  { id: "look", title: "外观", icon: "look" },
];

/** 菜单面板：点一项就打开（或切到）那个面板；底下是外观版本和窗口动作 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function menuPanel(
  model: ClientModel,
  open: ReadonlySet<string>,
  active: string | undefined,
): string {
  const style = model.settings.homeStyle;
  const items = DOCK_PANELS.filter((p) => p.id !== "menu")
    .map((p) => {
      const cls = `${open.has(p.id) ? " open" : ""}${active === p.id ? " active" : ""}`;
      return `<button type="button" class="menu-item${cls}" data-open="${p.id}" title="${p.title}">${iconByName(p.icon)}<span>${p.title}</span><i></i></button>`;
    })
    .join("");
  const pick = (id: HomeStyle, name: string, label: string) =>
    `<button type="button" class="${style === id ? "selected" : ""}" data-style-pick="${id}" title="${label}" aria-label="${label}" aria-pressed="${style === id}">${iconByName(name)}</button>`;
  const pin = model.pinned ? " active" : "";
  return `
    <button type="button" class="menu-expand" data-action="menu-toggle" title="展开菜单" aria-label="展开菜单">${iconByName("sidebar")}</button>
    <div class="menu-list">${items}</div>
    <div class="menu-foot">
      <div class="seg" role="group" aria-label="外观">
        ${pick("dark", "moon", "深色")}
        ${pick("light", "awake", "浅色")}
      </div>
      <div class="menu-acts">
        <span class="pin-wrap${pin}">${iconButton("pin", model.pinned ? "取消固定，小岛恢复悬停才展开" : "固定展开小岛", "pin")}</span>
        ${iconButton("reset", "恢复默认版面", "reset-dock")}
        ${iconButton("collapse", "收回灵动岛", "collapse")}
        ${iconButton("power", "退出测试", "quit")}
      </div>
    </div>`;
}

// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function chatPage(): string {
  return `
    <header class="chat-head">
      <i class="pulse-dot"></i>
      <span class="row-text"><b>改登录页的报错文案</b><small>claude · web · 第 3 步，共 5 步</small></span>
    </header>
    <div class="chat-body">
      <div class="msg me">把登录页的报错文案改得好懂一点，现在用户看不明白。</div>
      <div class="msg">我先看了登录页用到的 7 条报错。有 3 条只写了错误码，打算改成说明原因和下一步怎么做。</div>
      <div class="tool">${iconByName("eye")}<span>读了 login/errors.ts</span><small>7 条</small></div>
      <div class="tool">${iconByName("check")}<span>改了 3 条文案</span><small>+9 −3</small></div>
      <div class="ask">
        <b>要我顺手把注册页的同类文案也改了吗？</b>
        <small>在等你答复 · 不设超时</small>
        <div class="ask-acts">${iconButton("check", "改", "noop")}${iconButton("close", "不改", "noop")}</div>
      </div>
    </div>
    <footer class="chat-foot"><span>说点什么…</span>${iconButton("collapse", "发送", "noop")}</footer>`;
}

// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function tasksPage(): string {
  const tasks = [
    { state: "wait", title: "导出报表缺一列", meta: "web#131 · 在等你答复" },
    { state: "doing", title: "支付回调偶发超时", meta: "api#342 · agent 在查" },
    {
      state: "open",
      title: "登录页的报错文案看不懂",
      meta: "web#128 · 有 PR 等你审",
    },
    { state: "open", title: "升级构建工具", meta: "infra#57 · 阿哲提的" },
    { state: "open", title: "首页加载偏慢", meta: "web#119 · 小林提的" },
  ];
  return tasks
    .map(
      (t) => `<div class="iss">
        <i class="iss-dot ${t.state}"></i>
        <span class="row-text"><b>${t.title}</b><small>${t.meta}</small></span>
      </div>`,
    )
    .join("");
}
