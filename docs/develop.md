# 开发文档

## 技术选型

| 项目 | 结论 |
| --- | --- |
| 跨平台框架 | Wails v3.1.0（需要多窗口以支持外置插件，见 `readme.md` §界面）；开发需要 Go 1.26 及以上 |
| 插件运行时 | JS / TS；运行方式见 `docs/architecture.md` §插件机制 |
| 插件界面 | 声明式视图，由核心渲染；见 `docs/architecture.md` §声明式视图 |
| 文章快照 | git |
| 浏览器扩展技术 | 待定 |
| 后端语言 | Go |
| 数据库 | SQLite，驱动 `modernc.org/sqlite`（纯 Go，不引入 cgo）；存放内容见 `docs/architecture.md` §SQLite |
| 文件监听 | `github.com/fsnotify/fsnotify` |
| 钥匙串 | `github.com/zalando/go-keyring` |
| YAML | `go.yaml.in/yaml/v3`（节点 API，保留字段顺序与未知字段） |
| 前端框架 | Svelte 5 + TypeScript，Vite 构建，pnpm workspace 管理前端、`packages/` 与 `plugins/` |
| 编辑器内核 | 待 spike SP-1 决定（`docs/architecture.md` §待验证）；候选 ProseMirror、CodeMirror 6 |
| Markdown 处理 | unified / remark：`remark-parse`、`remark-gfm`、`remark-frontmatter`、`remark-stringify`、`remark-rehype`、`rehype-stringify`，类型包 `@types/mdast` |
| 测试 | Go `testing`、Vitest、Playwright |
| 代码检查与格式化 | `gofmt`、`go vet`、golangci-lint；TS / CSS 用 Biome，Svelte 类型检查用 `svelte-check` |
| 任务入口 | Taskfile（`task`） |
| 文档站点 | Hugo（extended）+ Hextra v0.13.0，以 Hugo Module 引入；见 §文档 |
| 字体 | Geist Serif、Geist、Geist Mono（npm `geist`）、Noto Serif SC；用途与打包见 `docs/design.md` §字体 |
| 图标 | Reicon（Outline）；规格见 `docs/design.md` §图标 |

依赖版本：除 Wails 外，引入时选择发布超过 7 天的版本，由 `go.sum` 与 `pnpm-lock.yaml` 锁定；不使用 `latest` 等浮动版本。表中未列出的依赖需先经用户确认再加入本表。

## 测试

| 层级 | 工具与环境 | 覆盖 | 时机 |
| --- | --- | --- | --- |
| Go 单元与集成 | `go test`，`t.TempDir`、临时数据库、`httptest` | front matter 合成与保留、原子写入、外部修改与冲突、发布记录随文件移动 / 复制、迁移、`netproxy` | 每次提交审查前 |
| 前端单元 | Vitest（假定时器） | 自动保存节奏、命令与模糊搜索、字数统计（WC-1 的例句为用例）、Markdown 往返语料、插件 RPC 与看门狗 | 每次提交审查前 |
| 界面 | Playwright，Chromium 与 WebKit 内核，`bridge` 换成内存实现 | `docs/design.md` §界面清单 中各界面的截图基线；另按 `docs/emphasis.md` §事项列表 第 6 条检查真实画面 | 改动界面时 |
| 端到端 | Playwright 驱动 Wails server 构建（SP-2 通过后），临时配置目录与文章库 | 文章库、保存、发布历史、便捷发布的主要流程 | 合并前 |
| WordPress 契约 | Docker 中的 WordPress 5.6 与最新版 | WP-1 ~ WP-5 | 发布前，或改动 WordPress 插件时 |
| 性能 | 启动打点；10 万字文档在 Playwright WebKit 中测按键到显示的延迟 | NF-2、NF-3 | 发布前，或改动编辑器时 |
| 原生冒烟 | macOS、Windows、Linux 手工清单 | 多窗口、钥匙串、回收站、在文件管理器中显示、HTML 剪贴板、快捷键 | 发布前 |

- `task check` 依次运行代码检查、类型检查、Go 与前端单元测试，是 §步骤 第 3 步「验证」的必过项；各层的具体命令随脚手架任务写入 `AGENTS.md` §构建与验证。
- Git hooks 只做快速检查（§Git hooks），不运行测试。
- CI 在三个平台上各构建一次并运行 `task check`。

## 文档

| 位置 | 内容 | 读者 | 形式 |
| --- | --- | --- | --- |
| `docs/` | 需求、界面设计、架构、模块 Spec、开发流程 | agents 与协作者 | 仓库内的 Markdown，不发布 |
| `site/` | 使用指南、插件开发指南与插件 API 参考、更新日志 | 用户、插件开发者 | Hugo + Hextra 构建的静态站点，中文 |

- 分工：`docs/` 写「要什么、为什么、怎么实现」，`site/` 写「怎么用」。插件清单字段与 `ctx` API 的用法在 `site/` 的插件开发文档写成后以它为准，`docs/architecture.md` §插件机制 只保留运行方式与设计取舍并引用它（`docs/emphasis.md` §事项列表 第 4 条）。
- 同步：改变用户可见行为的任务，同时更新使用指南；改变插件 API 的任务，同时更新插件开发文档与 `packages/plugin-api/` 的类型。
- 站点布局：`site/hugo.yaml`、`site/go.mod`（Hugo Module，独立于应用的 `go.mod`）、`site/content/`（`docs/guide/` 使用指南、`docs/plugins/` 插件开发、`changelog/` 更新日志）。构建产物 `site/public/`、`site/resources/_gen/` 与 `.hugo_build.lock` 不提交，建站任务同步更新 `.gitignore` 与 `AGENTS.md` §文件索引。
- 验证：`hugo --gc --minify` 构建无错误纳入 `task check`；页面视觉按 `docs/emphasis.md` §事项列表 第 6 条检查。
- 部署：待定，需要用户决定托管位置；推送与发布只在用户要求时进行（§Git 规则）。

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

### Spike 任务

用于在写 Spec 前验证技术问题（`docs/architecture.md` §待验证）。spike 代码放在任务分支的 `spikes/<slug>/` 下，审查通过后先以一个提交删除该目录，再合并；合并进 `main` 的只有写回 `docs/architecture.md` 的结论，代码留在分支历史中，可从合并提交的第二父提交找回。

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
