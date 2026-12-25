# .agents/skills · INDEX

项目 skill 全在这里，`.claude/skills` 软链到本目录，随项目提交。规范见 [docs/rules/12-ai-tools.md](../../docs/rules/12-ai-tools.md)。

| skill | 什么时候用 | 触发词 |
| --- | --- | --- |
| [create-skill](create-skill/SKILL.md) | 要新建 / 修改 skill 时先读它 | 建个 skill、沉淀成 skill、这活儿老做 |

## 外来 skill（emilkowalski/skills）

来源：GitHub `emilkowalski/skills`（commit `5feb474`，MIT License），原样装在 `.agents/skills/` 下（其中 5 个仅人工触发的 skill 补了 Codex 用的 `agents/openai.yaml`）。

**以本仓库规范为准**（[12-ai-tools](../../docs/rules/12-ai-tools.md) §1）：
- 时长与曲线只用 `client/src/index.css` 的五档时长和四条曲线（[08-motion](../../docs/rules/08-motion.md) §3），不写死 skill 里的自定义曲线/毫秒值。
- 不主动引入新依赖（硬规矩 8）；使用 `pick-ui-library` / `animate` / `choreograph` 时不擅自装 `motion/react` 等包。
- 不在仓库根建 `DESIGN.md`（会被 `make check` 拦下）；使用 `learn-taste` 时沉淀到 `docs/rules/` 或对应 skill。
- 不在 `client/` 另建 `.css` 文件（只允许 `index.css`、`motion.css` 与 `dockview.css`），颜色只用主题变量（硬规矩 6）。

| skill | 定位 | 触发方式 |
| --- | --- | --- |
| [ask-emil](ask-emil/SKILL.md) | 路由：根据当前场景推荐该用哪个 skill 或顺序 | 仅点名 |
| [emil-design-eng](emil-design-eng/SKILL.md) | 核心 UI 细节与动效设计工程原则 | 自动 / 点名 |
| [animate](animate/SKILL.md) | 从零设计并实现单个 Web 动效（附 `RECIPES.md`） | 自动 / 点名 |
| [choreograph](choreograph/SKILL.md) | 编排多个元素的协同动效、错峰与切换（附 `RECIPES.md`） | 自动 / 点名 |
| [gestures](gestures/SKILL.md) | 拖拽、滑动、抽屉等跟手且可打断的手势交互 | 自动 / 点名 |
| [animation-performance](animation-performance/SKILL.md) | 排查掉帧、合成层属性与主线程性能问题 | 自动 / 点名 |
| [animation-vocabulary](animation-vocabulary/SKILL.md) | 把模糊的动效描述反查成精确专业术语 | 自动 / 点名 |
| [apple-design](apple-design/SKILL.md) | Apple 界面与流体动效原则在 Web 上的应用 | 自动 / 点名 |
| [review-animations](review-animations/SKILL.md) | 严格审查当前 diff 里的动效代码（附 `STANDARDS.md`） | 仅点名 |
| [improve-animations](improve-animations/SKILL.md) | 只读审计全库动效并输出分优先级改造计划（附 `AUDIT.md`、`PLAN-TEMPLATE.md`） | 自动 / 点名 |
| [find-animation-opportunities](find-animation-opportunities/SKILL.md) | 只读排查界面中值得加动效、以及不该动的地方 | 自动 / 点名 |
| [remove-animations](remove-animations/SKILL.md) | 只做减法：移除多余、拖慢操作或无意义的动效 | 自动 / 点名 |
| [interrupt-ui](interrupt-ui/SKILL.md) | 中途打断各类动效并修复跳变、重播或阻塞点击问题 | 自动 / 点名 |
| [break-ui](break-ui/SKILL.md) | 用极端数据压测界面边界情况（附 `CATALOG.md`） | 自动 / 点名 |
| [fix-layout-shift](fix-layout-shift/SKILL.md) | 定位并修复加载和交互过程中的布局抖动（附 `CATALOG.md`） | 自动 / 点名 |
| [prototype](prototype/SKILL.md) | 并排做多套方案的交互原型供切换挑选（附 `PICKER.md`） | 仅点名 |
| [pick-ui-library](pick-ui-library/SKILL.md) | 按前端任务查询精选组件/动效库清单（遵循硬规矩 8） | 仅点名 |
| [learn-taste](learn-taste/SKILL.md) | 会话结束沉淀设计纠偏为规则（在本仓库改写进 `docs/rules/`） | 仅点名 |
| [ask-sonner](ask-sonner/SKILL.md) | Sonner 提示组件用法、样式与排障（本项目已装 `sonner`，附 `API.md`） | 自动 / 点名 |
| [mobile-native](mobile-native/SKILL.md) | 移动端 Web 体验细节（Web 窄屏/手机形态可参考） | 自动 / 点名 |
| [write-swift](write-swift/SKILL.md) | 现代 Swift 与 Swift 6 并发写法（仓库内 macOS Swift 脚本可参考） | 自动 / 点名 |
| [animate-expo](animate-expo/SKILL.md) | React Native / Expo 动效（本仓库非 RN，留作完整镜像，可按需删） | 自动 / 点名 |

新增 skill：读 `create-skill` → 在这张表加一行 → 单独提交。根 `AGENTS.md` 只链到本文件，加 skill 不用动它。

## 外来 skill（shadcn-ui/ui）

来源：GitHub `shadcn-ui/ui`（commit `c666d3c`），用户 2026-12-14 要求装上（「https://ui.shadcn.com/docs/skills 可以安装到本项目使用规范等等」），`npx skills add shadcn/ui` 装进本目录，来源与哈希记在仓库根 `skills-lock.json`；更新用 `npx skills update -p`。
用户同日定：「所有组件尽可能使用shadcn 作为底座，自己可以再加包装」（product.md 第 142 条）。

**以本仓库规范为准**（[12-ai-tools](../../docs/rules/12-ai-tools.md) §1）：
- 颜色不在组件里写，只改主题推导（`client/src/lib/theme-vars.ts` 和 `server/src/contract/theme/themes.ts`），硬规矩 6；不新建 `DESIGN.md`、不另建 `.css`。
- `npx shadcn add` 只加源码文件；它要装 npm 包时先按硬规矩 8 在 adr-002 登记理由，不登记就不要那个组件。
- 我们用的是 Base UI 版（`components.json` 的 `base-nova`），API 按 `rules/base-vs-radix.md` 的 base 那一半写。

| skill | 定位 | 触发方式 |
| --- | --- | --- |
| [shadcn](shadcn/SKILL.md) | 找、装、组合、改 shadcn 组件；表单、对话（chat）、样式、图标的写法 | 自动 / 点名 |
| [migrate-radix-to-base](migrate-radix-to-base/SKILL.md) | 把 Radix 写法的 shadcn 代码改成 Base UI 写法（抄 AI Elements 的 radix 示例时用） | 自动 / 点名 |

