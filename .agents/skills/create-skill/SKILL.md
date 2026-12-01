---
name: create-skill
description: 在 Deskmate 新建或修改一个项目 skill。用户说「建个 skill / 沉淀成 skill / 这个活儿老做，做成 skill」，或 AI 发现同一件事做到第三次时用。给出放哪、SKILL.md 模板、description 怎么写、建完的检查清单和软链的维护。
---

# create-skill · 怎么建 skill

规范全文 [docs/rules/12-ai-tools.md](../../../docs/rules/12-ai-tools.md)。

## 0. 该不该建

**同一件事做到第三次才建。** 只做过一次也值得建的：步骤多、漏一处就静默出错；有固定顺序；有项目专属的知识或踩过的坑；做完必须跑特定的验证。
不该建：一次性的事、只是把文档复述一遍、经常变的内容（那是文档）。

## 1. 放哪

```
.agents/skills/<名字>/SKILL.md      ← 实体，随项目提交（Codex 读这里）
.claude/skills -> ../.agents/skills  ← 软链，Claude Code 从这里读
```

目录名就是 skill 名，小写加连字符。附件（脚本、模板）放同一个目录。**不要把实体放进 `.claude/`**，那样两份会漂，Codex 也读不到。

## 2. SKILL.md 模板

```markdown
---
name: xxx
description: <一句话做什么> + <什么时候用：用户可能说的原话、碰到哪类文件>。
---

# xxx · 标题

## 0. 开工前
读哪几篇、确认什么前提。

## 1. 步骤
每步具体到文件路径和要改什么；顺序错了会返工的地方标出来。

## 2. 自查
跑什么命令、看什么结果。

## 3. 收工清单
□ …
```

**description 决定会不会被想起来用**：触发词（用户的原话）放前面，别把步骤概览写在触发词前面。

## 3. 正文怎么写

- 写步骤和踩过的坑，不写背景；背景在 `AGENTS.md`、`docs/rules/`，给链接。标准的真源仍是 `docs/rules/`，skill 和它不一致以规范为准。
- 读者一次要读的那条路径 ≤ 150 行；超了就拆，或者把细节挪回文档。
- **有副作用的**（推远端、发布、动用户的数据）：frontmatter 加 `disable-model-invocation: true`，同时放一份 `agents/openai.yaml` 写 `policy.allow_implicit_invocation: false` 给 Codex。两处说的是同一件事：只能人点名触发。
- 碰到某类文件就该想起来的，加 `paths:`；只给模型当背景知识的，加 `user-invocable: false`。

## 4. 建完

```
□ .agents/skills/INDEX.md 的表加一行
□ 相关目录的 AGENTS.md 里指一下（比如 design/AGENTS.md 指向 design-pet）
□ ls .claude/skills/<名字>/SKILL.md 看得到（软链正常）
□ node scripts/check-docs.mjs 通过
□ 单独提交：docs(skills): 新增 xxx
```

## 5. 软链丢了

```bash
rm -rf .claude/skills && ln -s ../.agents/skills .claude/skills && ls -l .claude/skills
```
