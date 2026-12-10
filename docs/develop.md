# 开发文档

## 技术选型

| 项目 | 结论 |
| --- | --- |
| 跨平台框架 | Wails v3.1.0（需要多窗口以支持外置插件，见 `readme.md` §界面）；开发需要 Go 1.26 及以上；Linux 默认栈为 GTK4 + WebKitGTK 6.0（Ubuntu 24.04+ / Debian 13+ 等），不是 GTK3 |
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
| 编辑器内核 | ProseMirror：`prosemirror-model`、`prosemirror-state`、`prosemirror-view`、`prosemirror-transform`、`prosemirror-commands`、`prosemirror-history`、`prosemirror-inputrules`、`prosemirror-keymap`、`prosemirror-tables`（SP-1 结论见 `docs/architecture.md` §架构验证；实现约束见 `docs/specs/plugins/editor-default.md` §实现） |
| Markdown 处理 | unified / remark：`remark-parse`、`remark-gfm`、`remark-rehype`、`rehype-stringify`，类型包 `@types/mdast`；front matter 由 Go 处理，序列化由编辑器插件自己实现，不引入对应 remark 包 |
| 测试 | Go `testing`、Vitest、Playwright |
| 代码检查与格式化 | `gofmt`、`go vet`、golangci-lint；TS / CSS 用 Biome，Svelte 类型检查用 `svelte-check` |
| 任务入口 | Taskfile（`task`） |
| 桌面打包 | wails3 CLI v3.1.0（与 Wails 库同版本）；Windows NSIS 3.12.0、macOS DMG、Linux AppImage / DEB / RPM（nfpm）；Windows Authenticode 签名与应用内更新签名见 §发布；macOS 公证仍待定 |
| 文档站点 | Hugo（extended）+ Hextra v0.13.0，以 Hugo Module 引入；见 §文档 |
| 字体 | Geist Serif、Geist、Geist Mono（npm `geist`）、Noto Serif SC；用途与打包见 `docs/design.md` §字体 |
| 图标 | Reicon（Outline）；规格见 `docs/design.md` §图标 |

依赖版本：除 Wails 外，引入时选择发布超过 7 天的版本，由 `go.sum` 与 `pnpm-lock.yaml` 锁定；不使用 `latest` 等浮动版本。表中未列出的依赖需先经用户确认再加入本表。

当前 `task build` 与 `task dev` 都是 Wails 非 production 开发构建；macOS 启用 `private_mac_apis` 的目的是程序化打开 WebView 开发者工具（`docs/specs/core/app.md` §调试）。该 tag 是 Wails 全局开关，也会选择 Wails 其他 macOS 私有实现路径，因此只允许非 production 开发构建使用；不影响 Windows 与 Linux。`--devtools` 是内部开发调试入口，不纳入终端用户指南。生产构建不启用 `private_mac_apis`；发布打包见 §发布。

## 测试

| 层级 | 工具与环境 | 用例来源 | 时机 |
| --- | --- | --- | --- |
| Go 单元与集成 | `go test`，`t.TempDir`、临时数据库、`httptest` | 各 Go 模块 Spec 的 §测试 | 每次提交审查前 |
| 前端单元 | Vitest（假定时器） | 各前端模块与 `packages/` Spec 的 §测试 | 每次提交审查前 |
| 界面 | Playwright，Chromium 与 WebKit 内核，`bridge` 换成内存实现 | `docs/design.md` §界面清单 中核心拥有界面的截图基线；外部插件内部界面由对应插件仓库验证；另按 `docs/emphasis.md` §事项列表 第 6 条检查真实画面 | 改动界面时 |
| 端到端 | Playwright 驱动 Wails server 构建（SP-2 已验证），临时配置目录与文章库 | 各 Spec §测试 中标注「端到端」的用例，含 `docs/specs/frontend/plugin-host.md` §测试插件 的故障隔离与能力用例 | 合并前 |
| WordPress 契约 | 独立仓库 `saffron-project/saffron-plugin-wordpress` 的 Docker 矩阵 | 该仓库 `docs/spec.md` §测试 | 发布 WordPress 插件前，或修改其 REST 发布行为时 |
| 性能 | 启动打点；10 万字文档在 macOS / Linux 的 Playwright WebKit、Windows 的 Playwright Chromium 中测按键到显示的延迟 | NF-2、NF-3 | 发布前，或改动编辑器时 |
| 原生冒烟 | macOS、Windows、Linux 手工清单 | 多窗口、钥匙串、回收站、在文件管理器中显示、HTML 剪贴板、真实用户粘贴图片、顶栏拖动 / 双击与窗口控制按钮、快捷键 | 发布前 |

Playwright 的 Chromium / WebKit 只是近似回归环境，不是真实的 WKWebView / WebKitGTK / WebView2：NF-1（三平台一致）与 NF-3（输入延迟）最终以发布前的真实 Wails WebView 手工冒烟为准，Playwright 结果只用于回归。

- `task check` 的必过项：代码检查、类型检查、Go 与前端单元测试（建站任务完成后再加上 `hugo --gc --minify` 构建无错误，见 §文档）；各层的具体命令随脚手架任务写入 `AGENTS.md` §构建与验证。
- Git hooks 只做快速检查（§Git hooks），不运行测试。
- CI 在三个平台上各构建一次、运行 `task check`，并运行可用的端到端测试；合并前必须完成该矩阵或在本机执行同一端到端命令。

## 文档

| 位置 | 内容 | 读者 | 形式 |
| --- | --- | --- | --- |
| `docs/` | 需求、界面设计、架构、模块 Spec、开发流程 | agents 与协作者 | 仓库内的 Markdown，不发布 |
| `site/` | 使用指南、插件开发指南与插件 API 参考、更新日志 | 用户、插件开发者 | Hugo + Hextra 构建的静态站点，中文 |

- 分工：`docs/` 写「要什么、为什么、怎么实现」，`site/` 写「怎么用」。插件契约（清单、`ctx` API、视图节点）的唯一权威定义是 `docs/specs/packages/plugin-api.md`；`site/` 的插件开发文档只是面向插件开发者的使用指南，两者不一致时以 Spec 为准并修正文档（`docs/emphasis.md` §事项列表 第 4 条）。
- 同步：改变用户可见行为的任务，同时更新使用指南；改变插件 API 的任务，同时更新插件开发文档与 `packages/plugin-api/` 的类型。
- 站点布局：`site/hugo.yaml`、`site/go.mod`（Hugo Module，独立于应用的 `go.mod`）、`site/content/`（`docs/guide/` 使用指南、`docs/plugins/` 插件开发、`changelog/` 更新日志）。构建产物 `site/public/`、`site/resources/_gen/` 与 `.hugo_build.lock` 不提交，建站任务同步更新 `.gitignore` 与 `AGENTS.md` §文件索引。
- 验证：建站任务完成后，`hugo --gc --minify` 构建无错误纳入 `task check`；页面视觉按 `docs/emphasis.md` §事项列表 第 6 条检查。
- 部署：待定，需要用户决定托管位置；推送与发布只在用户要求时进行（§Git 规则）。


## 发布

`.github/workflows/release.yml` 负责构建与发布桌面软件包；打包脚本在 `scripts/ci/`，安装包配置与图标在 `build/`。

- 触发：推送到 `main`；推送 `vX.Y.Z` 格式的 tag；或手动运行 workflow 并填写 `vX.Y.Z` tag（可选填完整 commit SHA 作为 target）。所有 Release 都绑定 tag 与 target commit；`main` 发布按触发顺序排队，不用新运行取消旧运行。发布汇总 job 使用跨 ref 的固定 concurrency group 串行执行，避免并行正式发布在读取现有 manifest 后交错覆盖固定更新 feed；各平台构建仍可并行。
- 平台产物：Windows x86-64 NSIS 安装包；macOS arm64 DMG；Linux x86-64 与 arm64 的 AppImage、DEB、RPM。
- 版本保留：`main` 推送创建 `main-<run>-<sha>` 滚动 prerelease，每次发布后只保留最新 10 个，超出的 Release 及其滚动 tag 会被删除；同一运行还会更新固定 `nightly` Release，作为当前 Nightly 的下载与更新入口。`vX.Y.Z` tag 创建正式 Release，不参与清理并永久保留；同一运行还会更新固定 `stable` Release，作为当前 stable 的下载与应用内更新入口。workflow artifact 只是作业间传递构建产物的临时载体，保留 7 天；长期产物以 GitHub Release assets 为准。
- Latest 标记：GitHub 不允许 prerelease 设为 Latest，因此固定 `nightly` Release 的 GitHub 元数据是 full release，并显式标记 Latest，使仓库首页 Releases 默认显示 Nightly；标题与说明仍明确它是不稳定的预发布构建。`main-<run>-<sha>`、`vX.Y.Z` 与固定 `stable` Release 都显式不设 Latest。
- 滚动版本：plan 列出 Releases，选择非 draft、非 prerelease 且 tag 符合 `vX.Y.Z` 的最高 semver 作为 stable 基准，不依赖会被固定 `nightly` 占用的 GitHub Latest；尚无 stable Release 时以 `v0.0.0` 为基准。`main` 滚动构建的 packageVersion 为 `X.(Y+1).<run>`，只用于安装包文件名与平台数字版本元数据，满足 Windows 安装包对数字 X.Y.Z 版本的要求；updater 版本为 `X.(Y+1).0-nightly.<run>`，注入应用并写入 nightly manifest。该 semver 顺序为 stable `X.Y.Z` < nightly `X.(Y+1).0-nightly.<run>` < 下一次 nightly < stable `X.(Y+1).0`，因此 stable 用户能发现 nightly，nightly 用户能持续前进，也能在对应 stable 发布后切回 stable 通道。stable Release 的 updater 版本与 tag 数字版本相同。
- What's Changed：由 `scripts/ci/release-notes.mjs` 根据 commits 生成。`main` 滚动 Release 对比上一个滚动 Release，正式 Release 对比上一个正式 Release；使用 first-parent 提交，最多列 100 条并附完整比较链接。
- 缓存：Go module / build cache、pnpm store 与 wails3 CLI 都在 workflow 中复用。
- Windows 签名与安装：行为要求见 `docs/emphasis.md` §事项列表 第 10 条。安装包按当前用户安装，不需要管理员权限，安装完成后启动的 Saffron 也不继承提升权限。配置 secret `WINDOWS_CERTIFICATE_BASE64`（PFX 证书的 Base64）时，workflow 解码证书后由 `scripts/ci/sign-windows-file.ps1` 给应用主程序、卸载程序与安装包签名并验证，作业结束时删除解码出的证书文件；PFX 有密码时还必须配置 secret `WINDOWS_CERTIFICATE_PASSWORD`。未配置证书时仍继续构建未签名 Windows 包。可用 repository variable `WINDOWS_TIMESTAMP_URL` 覆盖默认时间戳服务。macOS 只做 ad-hoc 签名，Linux 包未签名；macOS 公证仍待定，需要用户另行决定证书与分发策略。应用内更新使用 Wails v3.1.0 内置 updater 与 Ed25519 更新密钥：所有 Release 都要求配置 secret `UPDATE_SIGNING_PRIVATE_KEY`（PKCS#8 DER 的 Base64）与 `UPDATE_SIGNING_PUBLIC_KEY`（SPKI DER 的 Base64），可用 `node scripts/ci/generate-update-key.mjs` 生成一组新密钥；公钥在构建时注入应用，私钥只在 Release 汇总阶段签名 `update.json`。plan 阶段会在构建前验证两个 secret 都存在且公钥与私钥匹配。

- 应用内更新载荷：Windows 额外发布只含顶层 `saffron.exe` 的 `*-windows-x86_64-update.zip`；macOS 额外发布只含顶层 `Saffron.app` 的 `*-macos-arm64-update.zip`；Linux 直接以 AppImage 作为更新载荷，amd64 与 arm64 都写入 manifest。NSIS 安装器、DMG、DEB 与 RPM 不进入 updater manifest。stable 汇总阶段在生成 `SHA256SUMS.txt` 前运行 `node scripts/ci/build-update-manifest.mjs`，由它计算每个载荷的 SHA-256 digest，并用 Ed25519 私钥签名 digest；updater 验证的是该 digest 的签名。manifest 中 platform 使用 Go 值 `windows`、`darwin`、`linux`，arch 使用 `amd64` / `arm64`，stable manifest 的 channel 为 `stable`。
- 固定更新 feed：滚动构建把四个更新载荷与各平台安装包复制为 `saffron_nightly_*` 固定文件名，在同一暂存目录运行 `scripts/ci/build-update-manifest.mjs` 生成 channel 为 `nightly` 的 `update.json`，并生成该目录自己的 `SHA256SUMS.txt`；正式构建把四个更新载荷与各平台安装包复制为 `saffron_stable_*` 固定文件名，在同一暂存目录生成 channel 为 `stable` 的 `update.json` 与该目录自己的 `SHA256SUMS.txt`。`scripts/ci/publish-update-feed.sh` 把对应目录上传到固定 `nightly` 或 `stable` Release。固定文件名使每次上传覆盖旧资产，不在 feed Release 中累积历史载荷；版本号只写在 manifest 内。发布脚本先读取现有 `update.json`：候选版本不是更新版本时拒绝覆盖，只有同一版本且同一 target commit 的失败发布可以幂等重试；现有 Release 缺少 manifest 时，只有 tag 仍指向同一 target commit 才按中断发布恢复，否则拒绝覆盖。上传时先覆盖载荷，最后覆盖 manifest。

## 开发流程

多 agent 协作流程，基于 git 实现（`docs/emphasis.md` §事项列表 第 5 条）：用分支与 worktree 隔离任务，用提交记录任务说明与审查结论，用 hooks 强制规则。

### 角色

| 角色 | 职责 |
| --- | --- |
| 用户 | 决定需求与取舍；批准推送远端、删除未合并分支等破坏性操作 |
| 协调 agent | 拆分任务、创建任务、分派、合并、清理 |
| 执行 agent | 在任务自己的 worktree 中完成该任务 |
| 审查 agent | 独立审查任务分支，输出问题或审查结论，不提交 |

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

用于在写 Spec 前验证技术问题（`docs/architecture.md` §架构验证）。spike 代码放在任务分支的 `spikes/<slug>/` 下。流程：先在分支内审查 spike 结论是否成立；成立则以一个提交删除 `spikes/<slug>/` 并把结论写回 `docs/architecture.md` §架构验证 与受影响的模块 Spec / 技术选型，然后对分支的最终状态再审查一次，通过后合并。合并进 `main` 的只有文档结论，代码留在分支历史中，可从合并提交的第二父提交找回。

### 步骤

1. **创建**（协调）：按 §任务 创建分支、worktree 和任务说明。
2. **执行**（执行）：在任务 worktree 中工作；按 `AGENTS.md` §文件索引 读取文档，按 `AGENTS.md` §工作约定 做事；只改 Scope 内的文件，需要超出时先回报协调 agent 修改任务说明（追加一个空提交 `Update task: ...`）。
3. **验证**（执行）：按 `AGENTS.md` §构建与验证 自检，通过后再提交审查。
4. **同步**（执行）：`git rebase main`，解决冲突后重新验证。任务分支未推送前允许 rebase。
5. **审查**（审查）：读取任务说明与 `git diff main...task/<slug>`，对照验收条件、相关 Spec 和 `docs/emphasis.md` 输出问题列表，区分「必须修改」与「建议」。首次审查必须一次性提出当时能找到的全部问题，不得留到后续轮次。执行 agent 以新提交修复后，复审只核对既有问题是否已修复；除非发现会导致数据丢失、安全风险或验收条件不成立的重大问题，不得新增问题。若确认既有问题均已修复且无重大问题，结论写「确认修复，且无重大问题」。重复本步直到没有「必须修改」。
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

### 进度与资源登记

`AGENTS-LOCK.md` 是 agents 之间同步进度、避免资源冲突的登记表（`docs/emphasis.md` §事项列表 第 12 条）。它被 `.gitignore` 忽略，不进入任何提交。

- 位置：只读写主 worktree 根目录的 `AGENTS-LOCK.md`，即 `"$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/AGENTS-LOCK.md"`。在任务 worktree 中工作时也读写这个路径，不在任务 worktree 中创建副本。文件不存在时直接创建。
- 开始前：读全部条目；与已有条目冲突时先协调或等待，不冲突再追加自己的条目，然后才开始实际开发。
- 进行中：工作内容或占用资源变化时，及时更新自己的条目。
- 结束后：释放资源或工作结束（含放弃、中断）时，立即删除自己的条目；文件为空时可删除文件。
- 条目每项一行，只写必要信息：

  ```text
  - <agent / 任务分支> | 在做：<一句话> | 可能冲突：<文件、模块或「无」> | 占用：<端口、进程、worktree、数据目录等或「无」>
  ```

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
