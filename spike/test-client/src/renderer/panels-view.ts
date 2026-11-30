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
  { id: "library", title: "组件库", icon: "widgets" },
];

/** 菜单面板：点一项就打开（或切到）那个面板；左下角是「设置」 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function menuPanel(
  open: ReadonlySet<string>,
  active: string | undefined,
): string {
  const item = (p: DockPanelMeta) => {
    const cls = `${open.has(p.id) ? " open" : ""}${active === p.id ? " active" : ""}`;
    return `<button type="button" class="menu-item${cls}" data-open="${p.id}" title="${p.title}" aria-label="${p.title}">${iconByName(p.icon)}<span>${p.title}</span><i></i></button>`;
  };
  // 菜单面板自己、组件库（进入编辑时才出现）、布局（现在直接往灵动岛上拖，不在这里摆了）不列出来
  const hidden = ["menu", "library", "layout"];
  const items = DOCK_PANELS.filter((p) => !hidden.includes(p.id))
    .map(item)
    .join("");
  // 最上面一条和别的面板的标签栏一样高：左边空给红绿灯，旁边是收起菜单的按钮
  return `
    <div class="menu-top"><button type="button" class="tb-btn" data-action="menu-toggle" title="切换菜单：图标加文字、只有图标、隐藏" aria-label="切换菜单">${iconByName("sidebar")}</button></div>
    <div class="menu-list">${items}</div>
    <div class="menu-foot"><button type="button" class="menu-item" data-action="settings" title="设置（⌘,）" aria-label="设置">${iconByName("settings")}<span>设置</span></button></div>`;
}

// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function chatPage(): string {
  return `
    <header class="chat-head">
      <i class="pulse-dot"></i>
      <span class="row-text"><b>改登录页的报错文案</b><small>claude · <code>web</code> · 第 3 步，共 5 步</small></span>
    </header>
    <div class="chat-body">
      <div class="msg me">把登录页的报错文案改得好懂一点，现在用户看不明白。</div>
      <div class="msg">我先看了登录页用到的 7 条报错。有 3 条只写了错误码，打算改成说明原因和下一步怎么做。</div>
      <div class="tool">${iconByName("eye")}<span>读了 <code class="tool-file">login/errors.ts</code></span><small class="mono-num">7 条</small></div>
      <div class="tool">${iconByName("check")}<span>改了 3 条文案</span><small class="mono-num"><em class="diff-add">+9</em> <em class="diff-del">−3</em></small></div>
      <div class="ask" data-ask-card>
        <div class="ask-eyebrow"><i class="ask-dot"></i><span>等你拍板 · 不设超时</span></div>
        <b>要我顺手把注册页的同类文案也改了吗？</b>
        <small>改完会一并放进同一个 PR，等你审过再合。</small>
        <div class="ask-acts">${iconButton("check", "改", "ask-yes")}${iconButton("close", "不改", "ask-no")}</div>
      </div>
    </div>
    <footer class="chat-foot">
      <input type="text" class="chat-input" placeholder="说点什么…" aria-label="发给 agent（占位演示）" />
      ${iconButton("send", "发送", "chat-send")}
    </footer>`;
}

// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 client.ts 调用
function tasksPage(): string {
  const tasks = [
    {
      state: "wait",
      id: "web#131",
      title: "导出报表缺一列",
      meta: "在等你答复",
    },
    {
      state: "doing",
      id: "api#342",
      title: "支付回调偶发超时",
      meta: "agent 在查",
    },
    {
      state: "open",
      id: "web#128",
      title: "登录页的报错文案看不懂",
      meta: "有 PR 等你审",
    },
    {
      state: "open",
      id: "infra#57",
      title: "升级构建工具",
      meta: "阿哲提的",
    },
    {
      state: "open",
      id: "web#119",
      title: "首页加载偏慢",
      meta: "小林提的",
    },
  ];
  return tasks
    .map(
      (t) => `<div class="iss task-row">
        <i class="iss-dot ${t.state}"></i>
        <span class="row-text"><b>${t.title}</b><small><code class="iss-id">${t.id}</code> · ${t.meta}</small></span>
      </div>`,
    )
    .join("");
}
