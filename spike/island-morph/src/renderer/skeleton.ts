/**
 * 客户端窗口的占位内容。覆盖层里的假窗口和真窗口都调用它，
 * 这样形变动画的最后一帧和真窗口的第一帧画的是同一份东西。
 */
// biome-ignore lint/correctness/noUnusedVariables: 全局函数，由 overlay.ts 与 client.ts 调用
function renderSkeleton(root: HTMLElement, info: string[]): void {
  const nav = [70, 52, 64, 46, 58]
    .map((w) => `<b style="width:${w}%"></b>`)
    .join("");
  const lines = info.map((line) => `<li>${escapeHtml(line)}</li>`).join("");
  root.innerHTML = `
    <div class="sk">
      <aside class="sk-side">
        <div class="sk-lights"><i></i><i></i><i></i></div>
        <nav class="sk-nav">${nav}</nav>
      </aside>
      <main class="sk-main">
        <h1>Deskmate 测试客户端</h1>
        <p class="sk-sub">只验证形变动画与窗口衔接，内容都是占位</p>
        <ul class="sk-info">${lines}</ul>
        <div class="sk-actions">
          <button type="button" data-action="collapse">收回灵动岛</button>
          <button type="button" data-action="quit">退出测试</button>
        </div>
      </main>
    </div>`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}
