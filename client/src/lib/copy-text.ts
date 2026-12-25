/**
 * 把一段文字放进剪贴板，回成没成。
 * 局域网网页版是 http（不是安全上下文），浏览器不给 navigator.clipboard：以前所有复制钮点了没反应也不说。
 * 没有它、或者它拒绝了，就退到老办法（选中一个看不见的输入框再 execCommand），那个不挑上下文。
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 没权限、页面没焦点：试老办法
  }
  return legacyCopy(text);
}

function legacyCopy(text: string): boolean {
  const before = document.activeElement;
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.setAttribute("aria-hidden", "true");
  box.style.position = "fixed";
  box.style.top = "0";
  box.style.left = "0";
  box.style.opacity = "0";
  box.style.pointerEvents = "none";
  document.body.appendChild(box);
  try {
    box.select();
    box.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    box.remove();
    if (before instanceof HTMLElement) before.focus({ preventScroll: true });
  }
}
