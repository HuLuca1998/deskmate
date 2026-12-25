/**
 * 启动失败时那个系统对话框上的字（主进程自己画的，界面还没起来；docs/rules/14-i18n.md）。
 * 只说得出两样：出了什么错、去哪看日志。
 */
export function startupFailureText(
  systemLocale: string,
  reason: string,
  logFile: string | undefined,
): { title: string; body: string } {
  const zh = systemLocale.toLowerCase().startsWith("zh");
  const why =
    reason.trim().slice(0, 600) || (zh ? "（没有原因）" : "(no reason given)");
  const where = logFile
    ? zh
      ? `\n\n运行日志在：${logFile}`
      : `\n\nThe log is at: ${logFile}`
    : "";
  return zh
    ? { title: "Deskmate 没能启动", body: `${why}${where}` }
    : { title: "Deskmate could not start", body: `${why}${where}` };
}
