/**
 * CSS 的时长 → 毫秒。打包时样式会被压成 .34s 这种写法（340ms → .34s），单位两种都要认：
 * 只认 ms 时，舞台从变量读到的 .34s 被当成 0.34 毫秒，开关客户端的动画一帧就播完了（2026-12-01 自查量到 0 帧）。
 */
export function toMs(value: string): number {
  const n = Number.parseFloat(value);
  if (!Number.isFinite(n)) return 0;
  const unit = value.trim().toLowerCase();
  if (unit.endsWith("ms")) return n;
  if (unit.endsWith("s")) return n * 1000;
  return n;
}
