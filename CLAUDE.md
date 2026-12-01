@AGENTS.md

## 只对 Claude Code 说的

规则全在 `AGENTS.md`（上面那行把它整份导进来了）。不要往任何 `CLAUDE.md` 添加规则内容。这里只写 Claude 独有、Codex 没有的机制：

- **目录级 `AGENTS.md` 会自动到场**：你用 Read 打开某个目录下的文件时，那个目录的 `CLAUDE.md` → `AGENTS.md` 自动拉进上下文。`/compact` 之后根的这份会重新注入，目录级的要再读一次那个目录的文件才回来。
- **`.claude/skills` 是软链**，实体在 `.agents/skills/`（Codex 读那边）；新建 skill 照 `create-skill`，别把实体放进 `.claude/`。
- **`.claude/settings.json` 登记了守护钩子**（`.claude/hooks/guard.py`）：改生成物、改 acpp 会被拦下，stderr 会说该去哪儿改；写完 TypeScript / JSON / CSS 自动格式化。
- **按文件类型的规则在 `.claude/rules/`**：只在你处理匹配的文件时载入。那些文件只放摘录 + 链接，**真源仍在 `docs/rules/`**，两边不一致时以 `docs/rules/` 为准。
- **启动测试客户端走终端面板**：Bash 工具的沙箱里 Electron 起不来。用终端面板的工具跑 `AGENTS.md` §5 的启动命令，先停掉还在跑的旧进程；命令只能是可打印的 ASCII。
