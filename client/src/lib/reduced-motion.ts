/** 系统开了「减少动态效果」：入场、循环、倾斜都关掉（docs/rules/08-motion.md §6） */
export function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
