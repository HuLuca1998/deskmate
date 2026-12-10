# ADR-025 · Git 写操作第一批：更新、推送、强制推送

- **日期**：2026-12-10
- **状态**：已定
- **起因**：用户给了 GoLand 的分支管理截图，原话「尽可能参考他的，但是功能可以一点点补，比如右键，当前就是简单的更新 推送 强制推送，分支合并等等其他功能可以以后再说」（product.md 第 123 条）
- **关联**：[adr-020](adr-020-工作区与工作台.md) §2.4（git 怎么跑）、§2.5（写操作与「执行仓库里的程序」分开）；product.md 第 98、99 条
- **怎么定的**：Claude 定；界面（插件里的右键菜单、宿主的推送确认框）交给 Gemini

---

## 1. 决定

| 操作 | 做什么 | 谁点头 |
| --- | --- | --- |
| 更新 | 从远端取这个分支的新提交，本地**只做快进**；快进不了（两边都有新提交）就不动，回「分叉了」 | 给过「Git 写」授权就直接做 |
| 推送 | 把本地分支推到它的上游；没有上游就推到 `origin` 的同名分支并建立跟踪 | **每次**都由宿主弹确认框，主人点了才推 |
| 强制推送 | 确认框里「推送」按钮的下拉项 | 同上，主人在确认框里自己选；插件点名不了 |

插件能做的只有「请宿主更新这个分支」「请宿主打开这个分支的推送确认框」。推不推、强不强推，是主人在宿主画的框里点的——插件的 iframe 画出来的按钮不算数（adr-020 §1）。

---

## 2. 授权

- 清单多一项 `permissions.workspace.gitWrite: true`（不改 `git: "read"` 的写法：老宿主遇到不认识的字段会忽略，插件在老宿主上照样装得上）。
- 授权多一种能力 `gitWrite`，按「插件 × 项目」记，第一次用到时宿主问一次；设置里逐项可撤。没有读 Git 的授权不给写。
- 只给整仓库的项目；子目录项目不给写（adr-020 §2.5）。

---

## 3. 推送的确认框锁住什么

打开确认框时宿主先取一次远端，算出一份**预览**，主人看到的和最后推出去的必须是同一份：

```ts
interface PushPreview {
  requestId: string;
  plugin: string;
  project: { id: string; name: string };
  branch: string;            // 本地分支
  remote: string;            // 推到哪个远端
  remoteBranch: string;      // 远端的分支名
  localOid: string;          // 确认时本地分支指着的提交
  remoteOid: string | null;  // 确认时远端分支指着的提交；null = 远端还没有这个分支
  ahead: Commit[];           // 要推上去的提交（最多列 200 个，另给总数）
  aheadTotal: number;
  behind: number;            // 远端有、本地没有的提交数；> 0 时普通推送会被拒
  files: { path; added; deleted }[];  // 这些提交合起来改的文件（最多 2000 个，另给总数）
  filesTotal: number;
}
```

主人点了之后、真推之前再核对一遍：本地分支还指着 `localOid` 吗？不是就作废，回「分支变了，重新确认」。

- **推送**：`git push <remote> <localOid>:refs/heads/<remoteBranch>`。推的是锁住的那个提交号，不是分支名——点完到执行之间分支再动也推不出别的东西。
- **强制推送**：再加 `--force-with-lease=refs/heads/<remoteBranch>:<remoteOid>`（远端没有这个分支时冒号后面留空，意思是「必须还不存在」）。远端在确认之后又动过，这一推会被远端拒掉，不会盖掉别人刚推的。不用裸的 `--force`，也不用不带值的 `--force-with-lease`（adr-020 §2.4）。
- 第一次推一个没有上游的分支：推成功后把上游设成它。

确认框十分钟没人理就关掉，算取消。同一个插件对同一个项目同时只有一张。

---

## 4. 联网的 git 多一道检查

更新和推送会连远端。仓库自己的配置（`.git/config`）里有几样东西能让这一步变成「执行任意程序」，而仓库是 agent 和别人都能改的：

| 配置 | 怎么被用来执行程序 |
| --- | --- |
| `core.sshCommand`、`core.gitProxy`、`core.askPass` | 连 ssh / 走代理 / 要密码时直接执行它 |
| `credential.helper`、`credential.<地址>.helper` | 要凭证时执行它 |
| `remote.<名>.uploadpack`、`receivepack`、`vcs`、`proxy` | 本地路径的远端会在本机执行；`vcs` 会去找 `git-remote-<vcs>` |
| `url.<x>.insteadOf` / `pushInsteadOf` | 把正常地址悄悄换成别的 |
| `protocol.<x>.allow` | 放开默认关着的传输方式 |
| 远端地址是 `ext::…` 或 `<助手>::…` | 传输助手，等于执行命令 |

做法：联网之前读一遍**仓库这一层**的配置（`git config --local`，开了分工作树配置的再读 `--worktree`）。出现上表任何一项就**拒绝并说明是哪一项**，不悄悄跳过（adr-020 §2.5 的同一条规矩）。主人自己全局配置里的同名项不管——那是主人自己的机器。另外固定带 `-c protocol.ext.allow=never`。

以后要支持这些仓库，就是 adr-020 §2.5 说的「允许运行仓库里的程序」那一档单独授权，这次不做。

别的照 adr-020 §2.4：不经 shell、不弹密码框（`GIT_TERMINAL_PROMPT=0`，askpass 指到 `/usr/bin/false`）、`core.hooksPath=/dev/null`（所以**不跑 pre-push 钩子**，product.md 第 99 条）。要输密码才能连的远端会失败，回一句「这个远端要登录，先在终端里推一次让系统记住凭证」。

联网的限时 120 秒；同一个仓库的写操作排队，一次只跑一个。

---

## 5. 接口（并进插件接口 1.10，1.10 还没发布）

| 方向 | 怎么走 | 内容 |
| --- | --- | --- |
| 插件 → 宿主 | `POST __api/v1/git.update` | `{ project, branch }` → `{ status: "updated" \| "upToDate" \| "diverged" \| "noUpstream", from?, to? }` |
| 插件 → 宿主 | `POST __api/v1/git.push` | `{ project, branch }` → 主人答了才回：`{ status: "pushed" \| "forced" \| "cancelled" \| "stale" \| "rejected", detail? }` |
| 宿主 → 界面 | 推送 `workspace.pushRequested` / `workspace.pushClosed` | `PushPreview` / `{ requestId }` |
| 界面 → 宿主 | `POST /api/v1/workspace/answerPush` | `{ requestId, action: "push" \| "force" \| "cancel" }` |
| 界面 → 宿主 | `GET /api/v1/workspace/listPushes` | 还在等的确认框（重连、重开窗口后补出来） |

SDK：`ctx.git.update(project, { branch })`、`ctx.git.push(project, { branch })`。写完之后宿主照常发失效通知（`gitDirty`），各视图自己重取。

分支名只收 `[A-Za-z0-9._/-]`、不以 `-` 开头、不含 `..`；远端名从仓库配置里读，不由插件给。

---

## 6. 留到后面的

合并、变基、签出、新建 / 重命名 / 删除分支、工作树、提交、stash、拉取时自动合并。每加一样都照这篇的路子：具体操作而不是通用命令、危险的由宿主画确认框并锁住状态、联网的过 §4 的检查。

## 7. 没验证的

- 真的远端（GitHub，https + 钥匙串凭证、ssh + agent）：测试里用的是本机的裸仓库当远端。
- 很大的推送（上千个提交）预览要多久。
