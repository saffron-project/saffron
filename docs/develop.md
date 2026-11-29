# 开发文档

## 技术选型

| 项目 | 结论 |
| --- | --- |
| 跨平台框架 | Wails v3（需要多窗口以支持外置插件，见 `readme.md` §界面） |
| 插件运行时 | JS / TS |
| 文章快照 | git |
| 浏览器扩展技术 | 待定 |
| 前端框架 | 待定 |
| 编辑器内核 | 待定（内置编辑器的需求见 `readme.md` §插件类型 第 2 条） |
| 字体 | Geist Serif、Geist 静态 SemiBold / Bold（加粗时）、Geist Mono（npm `geist`）、Noto Serif SC（可变字重）；由主题插件随应用打包，离线可用；用途见 `docs/design.md` §字体 |
| 图标 | Reicon（Outline）；规格见 `docs/design.md` §设计风格 |

## 开发流程

多 agent 协作流程，基于 git 实现（`docs/emphasis.md` §事项列表 第 5 条）：用分支与 worktree 隔离任务，用提交记录任务说明与审查结论，用 hooks 强制规则。

### 角色

| 角色 | 职责 |
| --- | --- |
| 用户 | 决定需求与取舍；批准推送远端、删除未合并分支等破坏性操作 |
| 协调 agent | 拆分任务、创建任务、分派、合并、清理 |
| 执行 agent | 在任务自己的 worktree 中完成该任务 |
| 审查 agent | 独立审查任务分支，只输出问题，不提交 |

同一个 agent 可同时担任协调与执行；审查 agent 不能是该任务的执行 agent。

### 任务

一个任务对应一个分支 `task/<slug>`、一个 worktree `.worktrees/<slug>`（已被 `.gitignore` 忽略）。`<slug>` 用英文短横线命名。

任务说明写在任务分支的第一个提交（空提交）中，agent 无需额外上下文即可从 git 恢复任务：

```sh
git worktree add -b task/<slug> .worktrees/<slug> main
cd .worktrees/<slug>
git commit --allow-empty -F - <<'MSG'
Start task: <title>

Goal: <要达成什么，为什么>
Scope: <允许修改的文件 / 目录>
Acceptance: <验收条件>
Docs: <需要读取的文档，如 docs/specs/xxx.md>
MSG
```

常用查询：

| 目的 | 命令 |
| --- | --- |
| 查看任务说明 | `git show -s $(git rev-list --reverse main..task/<slug> \| head -n 1)` |
| 查看进行中的任务 | `git worktree list`、`git branch --list 'task/*'` |
| 查看任务改动 | `git diff main...task/<slug>` |
| 查看已完成的任务 | `git log --first-parent --oneline main` |

### 步骤

1. **创建**（协调）：按 §任务 创建分支、worktree 和任务说明。
2. **执行**（执行）：在任务 worktree 中工作；按 `AGENTS.md` §文件索引 读取文档，按 `AGENTS.md` §工作约定 做事；只改 Scope 内的文件，需要超出时先回报协调 agent 修改任务说明（追加一个空提交 `Update task: ...`）。
3. **验证**（执行）：按 `AGENTS.md` §构建与验证 自检，通过后再提交审查。
4. **同步**（执行）：`git rebase main`，解决冲突后重新验证。任务分支未推送前允许 rebase。
5. **审查**（审查）：读取任务说明与 `git diff main...task/<slug>`，对照验收条件、相关 Spec 和 `docs/emphasis.md` 输出问题列表，区分「必须修改」与「建议」。执行 agent 以新提交修复，重复本步直到没有「必须修改」。
6. **合并**（协调）：在主 worktree 中执行 `git merge --no-ff task/<slug>`，合并提交信息格式：

   ```text
   Merge task: <title>

   <为什么做、结果是什么>

   Reviewed-by: <审查者>
   ```

7. **清理**（协调）：`git worktree remove .worktrees/<slug>`，`git branch -d task/<slug>`。放弃未合并的任务需用户确认后才可 `git branch -D`。
8. **推送**：仅在用户要求时推送。

### 并行

- 并行任务的 Scope 不得重叠，协调 agent 在创建任务时检查。
- 依赖其他任务的任务，在前置任务合并后再从 `main` 创建。
- 每个执行 agent 只在自己的 worktree 中操作，不碰其他任务的分支。

### Git 规则

- `main` 只接收 `--no-ff` 任务合并，不直接提交（hook 强制）。
- 不改写 `main` 历史，不 force push。
- agent 不得使用 `--no-verify` 跳过 hooks；人类用户可自行决定。
- 提交信息：语言与粒度见 `AGENTS.md` §工作约定；标题不超过 72 字符（hook 强制）。

### Git hooks

hooks 位于 `.githooks/`，每个克隆执行一次 `git config core.hooksPath .githooks` 启用（所有 worktree 共享）。

| hook | 检查 |
| --- | --- |
| `pre-commit` | 禁止在 `main` 上直接提交（解决合并冲突的提交除外）；执行文件追溯检查 |
| `pre-merge-commit` | 执行文件追溯检查 |
| `commit-msg` | 标题非空且不超过 72 字符；全文仅含 ASCII |
| `check-traceability` | 被上面的 hook 调用：从 `AGENTS.md` 出发，沿 Markdown 中反引号包裹的路径（以 `/` 结尾表示整个目录）检查每个被跟踪文件都可追溯，对应 `docs/emphasis.md` §事项列表 第 1 条 |
