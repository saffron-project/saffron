# AGENTS.md

本文件是 AI agents（以及人类协作者）在本仓库工作的首要指引，也是全仓库文件索引的根。

## 项目概述

**Saffron**：一款用于文章写作的跨平台桌面软件，配套浏览器扩展。

- 设计宗旨（所有决策的最终依据，冲突时按顺序取舍）：见 `readme.md` §设计宗旨
- 插件类型及核心与插件的分工：见 `readme.md` §插件类型
- 插件界面位置：见 `readme.md` §插件界面位置
- 写作格式、文章存储与快照：见 `readme.md` §写作
- 界面形态、侧边栏、弹出框：见 `readme.md` §界面
- 浏览器扩展职责：见 `readme.md` §浏览器扩展
- MVP 范围：见 `readme.md` §MVP 范围
- 技术选型（已定与待定项）：见 `docs/develop.md` §技术选型

## 文件索引

| 路径 | 说明 | 何时必须读取 |
| --- | --- | --- |
| `AGENTS.md` | 本文件 | 任何任务开始前 |
| `docs/emphasis.md` | 用户强调过的事项 | 任何任务开始前；用户强调新要求时 |
| `AGENTS-LOCK.md` | agents 间进度与资源占用登记；被 `.gitignore` 忽略，只存在于主 worktree 根目录，规则见 `docs/develop.md` §进度与资源登记 | 实际开发工作开始前（读并登记）、工作或占用变化时（更新）、释放资源或工作结束时（删除自己的条目） |
| `readme.md` | 项目需求（含 MVP 范围） | 涉及需求理解、产品范围、MVP 取舍或设计取舍时；需求与其他文档冲突时 |
| `.gitignore` | Git 忽略规则 | 新增构建产物、依赖目录、本地配置或密钥类文件时 |
| `.editorconfig` | 编辑器格式约定 | 新增文件类型或调整代码格式规范时 |
| `.gitattributes` | Git 文本换行与检出约定 | 修改跨平台换行行为或排查平台相关格式检查时 |
| `docs/assets/wireframe.png` | 界面草图 | 涉及 UI 布局、窗口形态、插件面板或交互设计时 |
| `docs/prd.md` | 产品需求文档：MVP 功能需求与验收标准 | 新增/修改功能、判断某功能是否在范围内时 |
| `docs/design.md` | 界面与交互设计 | 修改界面结构、视觉或交互时 |
| `docs/assets/design/prototype/` | 界面 HTML 原型（设计图），用法见 `docs/design.md` §界面清单 | 涉及界面视觉、交互或需要核对某个界面的设计图时 |
| `docs/architecture.md` | 架构：模块划分、插件机制、数据与数据流、文件布局、架构验证 | 修改模块边界、插件机制、数据流、存储结构或目录布局时；编写模块 Spec 前 |
| `docs/develop.md` | 技术选型、测试流程、基于 git 的 agent 开发流程、Git hooks | 编写代码、引入依赖、构建/测试/提交前；创建、执行、审查、合并任务时；涉及技术选型时 |
| `.githooks/` | Git hooks（启用方式与检查内容见 `docs/develop.md` §Git hooks） | 修改提交规则或 hook 行为时；hook 报错需要排查时 |
| `frontend/` | Svelte 界面、桥接、宿主与测试 | 修改前端、运行界面测试或接入 Wails 时 |
| `plugins/editor-default/` | ProseMirror 默认编辑器 | 修改编辑器语法、序列化或交互时 |
| `docs/specs/` | 各模块 Spec，索引为 `docs/specs/index.md` | 实现或修改某模块前，按索引读取该模块的 Spec |
| `internal/` | Go 核心实现与测试（各包对应 `docs/specs/core/`） | 修改核心服务、绑定或运行 Go 测试时 |
| `go.mod` | Go 模块与固定依赖版本 | 修改 Go 依赖或构建时 |
| `go.sum` | Go 依赖校验锁 | 更新依赖或验证供应链时 |
| `testdata/markdown/` | Markdown 往返语料（ED-3） | 修改 Markdown 解析、序列化或编辑器往返行为时 |
| `main.go`、`internal/app/` | Wails 入口、装配、窗口与退出保存 | 修改应用启动、退出、窗口或资源路由时 |
| `package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml` | 前端工作区与依赖锁定 | 安装、更新依赖或调整工作区时 |
| `Taskfile.yml`、`scripts/` | 构建、开发与验证入口 | 修改构建流程或执行验证时 |
| `biome.json` | TS / CSS 格式与检查规则 | 调整前端检查或排查格式错误时 |
| `.github/workflows/` | 三平台验证与 Release 发布 | 修改 CI、发布流程或排查平台构建时 |
| `build/` | 桌面安装包配置、图标与打包资源 | 修改安装包、应用图标、版本元数据或发布打包时 |
| `site/` | 用户指南、插件指南与更新日志 | 修改用户可见行为、插件 API 或使用文档时 |
| `site/content/docs/plugins/_index.md` | 插件开发指南：存储库配置、本地验证、打包与插件市场发布 | 进行插件相关开发时，包括编写或审查插件、创建或配置插件存储库、修改插件打包/发布流程或插件使用文档 |
| `plugins/embed.go` | 内置插件构建资源嵌入 | 修改插件打包或应用资源装配时 |
| `packages/` | 共享包类型、Worker RPC 与 Markdown 实现及契约测试 | 修改共享契约、插件通信、Markdown 处理或构建共享包时 |
| `plugins/` | 内置插件源码、清单、构建脚本与离线字体 | 修改内置插件或打包插件时 |
| `testdata/plugins/` | 插件能力与故障验收插件 | 验证插件宿主能力时 |

代码布局见 `docs/architecture.md` §文件布局。

## GitHub 组织插件仓库

本仓库属于 GitHub 组织 `saffron-project`。下列仓库不在本仓库文件索引内；任务触及对应范围时必须读取目标仓库当前内容，不要仅凭本仓库中的引用推断。

| 仓库 | 说明 | 何时必须读取 |
| --- | --- | --- |
| `saffron-project/saffron-plugins` | 插件市场索引仓库（插件包来源索引）；实际插件包由各插件仓库的 GitHub Release 提供，客户端读取的索引格式见 `docs/specs/core/market.md` §插件索引，收录流程见 `site/content/docs/plugins/_index.md` §发布与插件市场 | 修改插件市场索引、收录或下架插件、排查插件市场条目或插件 Release 未进入索引时 |
| `saffron-project/saffron-plugin-wordpress` | WordPress 发布插件的独立存储库 | 修改或审查 WordPress 发布插件、核对其契约测试或发布流程时 |
| `saffron-project/saffron-plugin-telegram` | Telegram 频道发布插件的独立存储库 | 修改或审查 Telegram 发布插件、核对其发布流程时 |

本仓库内的 `plugins/` 只表示随应用构建的内置插件；组织内独立的 `saffron-plugin-*` 仓库不随本仓库构建。第一方参考实现的选择见 `site/content/docs/plugins/_index.md` §参考实现。

## 项目路线

1. [x] 初始化仓库、AGENTS.md
2. [x] 完善设计
3. [x] 设置基于 agents 的开发流程
4. [x] 完成 prd、design、develop 三份文档
5. [x] 技术选型、模块拆分、各模块 Spec

## 工作约定

- **用户强调事项**：见 `docs/emphasis.md` §事项列表，必须遵守。
- **进度与资源登记**：实际开发工作必须读写**主 worktree** 中的 `AGENTS-LOCK.md`（在任务 worktree 中工作时也一样），释放资源或工作结束后必须删除自己的条目，见 `docs/emphasis.md` §事项列表 第 12 条。
- **开发流程**：所有改动按 `docs/develop.md` §开发流程 进行。
- **文档先行**：实现任何模块前，先有对应 Spec；行为变更需同步更新 Spec / 设计文档。
- **不引入未确认的依赖**：未在 `docs/develop.md` 中确认的框架或依赖，不要擅自引入。
- **最小改动**：不做未被需求要求的功能。
- **语言**：文档使用中文；代码标识符、提交信息使用英文。
- **提交**：一次提交只做一件事，提交信息说明「为什么」。
- **不确定时**：按 §文件索引 的读取时机查阅文档，仍不明确再向用户提问，不要臆测需求。

## 构建与验证

- 首次克隆后启用 Git hooks：见 `docs/develop.md` §Git hooks。
- 提交前：hooks 自动执行文件追溯与提交信息检查；也可手动运行 `.githooks/check-traceability`。
- 环境与测试分层：见 `docs/develop.md` §技术选型、§测试。安装 pnpm 10.20.0 与 Task 后执行 `task install`。
- 开发：`task dev`；构建：`task build`；检查、类型检查与单元测试：`task check`。
- 像素截图基线当前覆盖 macOS 的 Chromium / WebKit；其他平台仍执行功能回归，发布前原生核验见 `docs/develop.md` §测试。
- 界面回归：首次执行 `pnpm --filter @saffron/frontend exec playwright install chromium webkit`，再执行 `task e2e`。
- Wails server 交互入口：`task server`；真实后端自动回归：`task e2e:server`；文档：`task docs`。
