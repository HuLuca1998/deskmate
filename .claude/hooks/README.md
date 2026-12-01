# .claude/hooks · 守护钩子

`AGENTS.md` 写的是建议，钩子才是保证。`guard.py` 一个脚本挂两个事件，Claude 和 Codex 共用：

| 事件 | 做什么 |
| --- | --- |
| `PreToolUse` | 编辑落在生成物上，或者落在只读的 acpp 仓库里 → exit 2 拒绝，stderr 说清为什么、该去哪儿改 |
| `PostToolUse` | 刚写完的 TypeScript / JSON / CSS → Biome 格式化：正式代码用仓库根的配置，`spike/` 用它自己的；`design/` 不管 |

受保护的路径在 `guard.py` 的 `PROTECTED` 表里，判据统一是**「这个文件是别处生成的，手改下次生成就被覆盖」**：
`design/icons/out/`（图标导出）· `design/pet/skins/furkid.js`（像素生成器）· `app/dist/`、`spike/*/dist/`（编译结果）· `build/`（打包出的 .app）。
加了新的生成物就在表里加一行，并在 `test_guard.py` 里加一条测试。

## 两边都登记了

| | Claude Code | Codex |
| --- | --- | --- |
| 登记在 | `.claude/settings.json` 的 `hooks` | `.codex/hooks.json` |
| 仓库根怎么找 | `$CLAUDE_PROJECT_DIR` | 没这个变量，脚本问 `git rev-parse` |
| 改文件的工具 | Edit / Write，payload 里有 `file_path` | apply_patch，路径在补丁正文的 `*** Update File:` 行里，脚本两种都认 |
| 信任 | 第一次会话会提示确认 | 先 trust 项目，再在 `/hooks` 里按哈希审阅；**脚本改了要重新信任** |

事件里的 `cwd` 决定相对路径怎么解，所以从子目录起的会话也拦得住。在 worktree 里时，兄弟仓库 acpp 从主仓库的位置算。

## 放行清单

`.claude/settings.json` 的 `permissions.allow` 和 `.codex/rules/deskmate.rules` 是同一批命令，只是语法不同：
**只放行只读或幂等、且不碰远端的**（仓库根和 spike 的一键验证和它的每一步、只读的 git）。启动 Electron、导出图标、提交、推分支不在其中，那些每次都该问。
`deny` 挡住编译结果、打包产物和 `node_modules` 进上下文。

## 自己试一下

```bash
npm run test-hooks                            # 全部测试，仓库根的 npm run verify 也会跑
echo '{"tool_input":{"file_path":"design/icons/out/a.png"}}' | python3 -I .claude/hooks/guard.py pre-tool-use; echo $?   # 2
```

项目级 `.claude/settings.json` 里的钩子会执行命令，Claude Code 第一次会要你确认。
