# .agents/skills/ · 项目 skill

清单见 [INDEX.md](INDEX.md)，怎么建见 [create-skill](create-skill/SKILL.md)，规范见 [docs/rules/12-ai-tools.md](../../docs/rules/12-ai-tools.md)。

- 一个 skill 一个目录，目录里 `SKILL.md` + 可选附件（脚本、模板）。
- **实体为什么在 `.agents/` 不在 `.claude/`**：`.agents/skills/` 是 Codex 认的路径，它不读 `.claude/`；Claude Code 只读 `.claude/skills/`。
  所以实体放这里、`.claude/skills` 软链过来，一份实体两边都读。软链丢了：`ln -s ../.agents/skills .claude/skills`。
- Gemini（Antigravity）没有 skill 机制，按 `AGENTS.md` 里的链接直接读 `SKILL.md`。
- skill 和代码不符 → 改 skill 并告诉用户。变更单独提交：`docs(skills): …`。
