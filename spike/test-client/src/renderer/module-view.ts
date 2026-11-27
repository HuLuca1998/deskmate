/**
 * 画一个模块。岛上、编辑器的画布、模块库用的是同一份，
 * 保证摆的时候看到的就是岛上的样子。attrs 是要加在最外层元素上的属性。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由各页面脚本调用
function renderModule(entry: CatalogEntry, attrs: string): string {
  const label = escapeHtml(entry.label);
  if (entry.shape === "button") {
    const on = entry.on ? " on" : "";
    return `<div class="mod mod-button${on}" ${attrs} role="button" title="${label}" aria-label="${label}">${iconByName(entry.icon)}</div>`;
  }
  if (entry.shape === "pill") {
    return `<div class="mod mod-pill" ${attrs} title="${label}">${iconByName(entry.icon)}<b>${escapeHtml(entry.badge ?? "")}</b></div>`;
  }
  if (entry.shape === "status") {
    return `<div class="mod mod-status" ${attrs} title="${label}">
      <span class="pulse"></span>
      <span class="status-text">${escapeHtml(entry.title ?? entry.label)}</span>
      <span class="bar"><i></i></span>
    </div>`;
  }
  return `<div class="mod mod-card" ${attrs} title="${label}">
    <div class="card-title">${escapeHtml(entry.title ?? entry.label)}</div>
    <div class="card-meta">${escapeHtml(entry.meta ?? "")}</div>
    <div class="card-actions">
      ${iconButton("check", "同意", "noop")}
      ${iconButton("eye", "看全文", "noop")}
      ${iconButton("close", "不同意", "noop")}
    </div>
  </div>`;
}

/** 模块在网格里的位置，写成 CSS 网格的行列 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由各页面脚本调用
function gridArea(m: { x: number; y: number; w: number; h: number }): string {
  return `grid-column:${m.x + 1} / span ${m.w};grid-row:${m.y + 1} / span ${m.h}`;
}
