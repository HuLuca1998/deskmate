/**
 * 页面健康：安全策略（index.html 的 CSP）拦下的东西只进控制台、不抛错——字体被拦过一整个版本（0.6.0）没人发现。
 * 开页面前 watchHealth(page)，走完一遍再 report(step)：没拦下任何东西、正文字体 Inter 真的载上了。
 */
export function watchHealth(page) {
  const blocked = [];
  page.on("console", (m) => {
    if (/Content Security Policy/.test(m.text())) blocked.push(m.text().slice(0, 160));
  });
  return async (step) => {
    step("安全策略没拦下任何东西", blocked.length === 0, blocked.slice(0, 2).join(" | "));
    const inter = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.fonts].some((f) => /Inter/.test(f.family) && f.status === "loaded");
    });
    step("正文字体 Inter 真的载上了", inter);
  };
}
