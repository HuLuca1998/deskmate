/** 「几月几日 时:分」的时间戳（24 小时制）：设置里各处的「上次检查」用；seconds 再带上秒 */
export function formatStamp(at: number | string, locale: string, seconds = false): string {
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" as const } : {}),
    hourCycle: "h23",
  }).format(new Date(at));
}
