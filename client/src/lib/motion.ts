/**
 * 动效的五档时长，给 WAAPI（element.animate 要数字）用：和 index.css 里 :root 的 --dur-1～5 一模一样，
 * 测试（motion.test.ts）读样式表对着查，改一边忘了另一边会拦下来。CSS 里一律写 duration-(--dur-n)。
 * docs/rules/08-motion.md §3。
 */
export const DUR = { 1: 120, 2: 200, 3: 260, 4: 340, 5: 480 } as const;

/** 退场 = 进场 × 0.6 */
export const exit = (ms: number) => Math.round(ms * 0.6);

/** 曲线：和 index.css 里的同名变量一致 */
export const EASE = {
  outSoft: "cubic-bezier(0.2, 0.8, 0.2, 1)",
  pop: "cubic-bezier(0.2, 0.9, 0.25, 1.06)",
  move: "cubic-bezier(0.32, 0, 0.18, 1)",
  in: "cubic-bezier(0.4, 0, 1, 1)",
} as const;
