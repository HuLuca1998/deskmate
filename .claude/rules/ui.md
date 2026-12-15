---
paths:
  - "client/src/**/*.ts"
  - "client/src/**/*.tsx"
  - "client/src/**/*.css"
---

# 写界面、样式、动效时

真源 [06-ui.md](../../docs/rules/06-ui.md)、[07-color.md](../../docs/rules/07-color.md)、[08-motion.md](../../docs/rules/08-motion.md)；三篇怎么读见 06-ui §0。

**硬规矩（★，违反不提交）**

- 颜色只走主题变量（`theme-vars.ts` 推出来的 CSS 变量），不写 hex / rgb / 颜色名；每个主题文字对底 ≥ 4.5:1。
- 动画默认只动 `transform` 和 `opacity`；例外量过帧，结果写在代码旁。
- 动作按钮用图标，用途写进悬停提示（`Tip`）和 `aria-label`；让主人拍板后果的按钮写字。
- 触屏命中区 ≥ 44；照顾「减少动态效果」；盖满整屏的覆盖窗口点击穿透、不抢焦点。
- 用户定的产品行为（◆，带条号）只听用户本人。

**其余都是「现在的样子」，不是上限**

- 尺寸档、圆角、层次、时长曲线、组件长相都可以做得更好：先想主人什么时候、怎么用这一块，放开做成实物，截图看（一深一浅、三种尺寸），定了再回去改规范。
- 底座用 shadcn（base-rhea）和 AI Elements，自己包一层；新数值进 `index.css` / `theme-vars.ts` 当变量，不散写在组件里。
- 交给用户前跑 `make web-check`；真客户端不在用户桌面上起，用户靠发布后更新正式版来试。
