# 12 · skill、钩子与 AI 工具的配置

本项目由 Claude、Codex、Gemini 一起干活。这篇说清每样配置放哪、为什么这么放，**一份实体、几家都读**。

| 放什么 | 在哪 | 谁读 |
| --- | --- | --- |
| 规矩 | `AGENTS.md`（根和目录级）+ `docs/rules/` | 三家都读；Claude 经 `CLAUDE.md` 的 `@AGENTS.md` 导入 |
| 按文件类型的规矩摘录 | `.claude/rules/*.md`（带 `paths:` 头） | 只 Claude；真源仍在 `docs/rules/` |
| skill | `.agents/skills/<名字>/SKILL.md`，`.claude/skills` 是软链 | Codex 读 `.agents/`，Claude 读 `.claude/`；Gemini 按链接直接读文件 |
| 钩子脚本 | `.claude/hooks/` | Claude 在 `.claude/settings.json` 登记，Codex 在 `.codex/hooks.json` 登记 |
| 命令放行清单 | `.claude/settings.json` 的 `permissions` / `.codex/rules/deskmate.rules` | 同一批命令，两种语法 |

**个人偏好不进仓库**：模型、审批方式、沙箱这类在各人的 `~/.claude/`、`~/.codex/config.toml` 里。仓库里只放项目事实。

---

## 1. skill ★

skill 是**把重复做的事固化成的操作手册**，AI 读了一次做对。清单只在 [.agents/skills/INDEX.md](../../.agents/skills/INDEX.md)。

- **实体只在 `.agents/skills/`**：Codex 只认这个路径，Claude 只认 `.claude/skills/`，软链让两边读同一份。不要把实体放进 `.claude/`，两份会漂。
  软链丢了（Windows 克隆会退化成文本文件）：`ln -s ../.agents/skills .claude/skills`。
- **什么时候建**：同一件事做到第三次。步骤多易漏、有固定顺序、有项目专属的坑、做完必须验证的，做一次就可以建。
- **怎么建**：先读 [create-skill](../../.agents/skills/create-skill/SKILL.md)。`description` 把用户的原话（触发词）放前面，它决定会不会被想起来用。
- **标准不写进 skill**：skill 写步骤和坑，标准的真源在 `docs/rules/`，skill 给链接；两边不一致以规范为准。
- **有副作用的**（推远端、发布、动用户数据）只能人点名触发：Claude 的 frontmatter 加 `disable-model-invocation: true`，
  Codex 在 `<skill>/agents/openai.yaml` 写 `policy.allow_implicit_invocation: false`，两处都要写。
- skill 和代码不符当次改并告诉用户；变更单独提交 `docs(skills): …`。

## 2. 钩子 ★

**必须每次都守、零例外的规矩用钩子拦，文档只负责解释为什么。** 说明全文在 [.claude/hooks/README.md](../../.claude/hooks/README.md)。

- 钩子脚本只有一份（`.claude/hooks/guard.py`），两家都登记。Claude 和 Codex 的协议同构（stdin 一个 JSON、exit 2 阻断、stderr 回给模型），
  但工具名不同，所以脚本**不认工具名，只认路径**；Codex 的 apply_patch 要从补丁正文里捞路径。
- 现在拦的：改生成物（`build/` 下的编译结果和打包产物、shadcn 生成的 `client/src/components/ui/`）、改只读的 acpp 仓库。顺手做的：写完 TypeScript / JSON / CSS 当场用 Biome 格式化。
- 加一条拦截 = `PROTECTED` 表加一行 + `test_guard.py` 加一条测试（`make check` 会跑），照 [09-testing](09-testing.md) 跑基础和变异两轮。
- 钩子只拦**能从路径判断的**事。「整屏覆盖窗口不接收点击」这类要读代码才判断得了的，仍靠规范和测试。

## 3. 放行清单

两边列同一批命令：**只放只读或幂等、且不碰远端的**。启动 Electron、导出、提交、推送每次都问。
Codex 是前缀匹配：放行 `git branch` 就等于放行 `git branch -D`，所以只放 `--show-current`。加命令两边一起加。

## 4. 为什么暂时不放子代理定义

两家都支持子代理（`.claude/agents/`、`.codex/agents/`）。本项目暂时不放：对抗式审查交给**另一个模型**更有效（Claude 和 Codex 互审），
同一个模型的子代理容易复述自己的盲点。出现「同一套只读检查每次改动后都要机械重跑」的场景再加，两边各写一份并记在这里。
