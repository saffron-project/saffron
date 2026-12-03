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
| `readme.md` | 项目需求（含 MVP 范围） | 涉及需求理解、产品范围、MVP 取舍或设计取舍时；需求与其他文档冲突时 |
| `.gitignore` | Git 忽略规则 | 新增构建产物、依赖目录、本地配置或密钥类文件时 |
| `.editorconfig` | 编辑器格式约定 | 新增文件类型或调整代码格式规范时 |
| `docs/assets/wireframe.png` | 界面草图 | 涉及 UI 布局、窗口形态、插件面板或交互设计时 |
| `docs/prd.md` | 产品需求文档：MVP 功能需求与验收标准 | 新增/修改功能、判断某功能是否在范围内时 |
| `docs/design.md` | 界面与交互设计 | 修改界面结构、视觉或交互时 |
| `docs/assets/design/prototype/` | 界面 HTML 原型（设计图），用法见 `docs/design.md` §界面清单 | 涉及界面视觉、交互或需要核对某个界面的设计图时 |
| `docs/architecture.md` | 架构：模块划分、插件机制、数据与数据流、文件布局、架构验证 | 修改模块边界、插件机制、数据流、存储结构或目录布局时；编写模块 Spec 前 |
| `docs/develop.md` | 技术选型、测试流程、基于 git 的 agent 开发流程、Git hooks | 编写代码、引入依赖、构建/测试/提交前；创建、执行、审查、合并任务时；涉及技术选型时 |
| `.githooks/` | Git hooks（启用方式与检查内容见 `docs/develop.md` §Git hooks） | 修改提交规则或 hook 行为时；hook 报错需要排查时 |
| `docs/specs/` | 各模块 Spec，索引为 `docs/specs/index.md` | 实现或修改某模块前，按索引读取该模块的 Spec |
| `testdata/markdown/` | Markdown 往返语料（ED-3） | 修改 Markdown 解析、序列化或编辑器往返行为时 |

代码目录随脚手架任务补充到此处，布局见 `docs/architecture.md` §文件布局。

| `packages/` | 共享包类型、Worker RPC 与 Markdown 实现及契约测试 | 修改共享契约、插件通信、Markdown 处理或构建共享包时 |
| `plugins/` | 内置插件源码、清单、构建脚本与离线字体 | 修改内置插件或打包插件时 |
| `testdata/plugins/` | 插件能力与故障验收插件 | 验证插件宿主能力时 |
| `e2e/wordpress/` | WordPress 双版本契约环境与运行说明 | 修改 WordPress REST 发布行为时 |

## 项目路线

1. [x] 初始化仓库、AGENTS.md
2. [x] 完善设计
3. [x] 设置基于 agents 的开发流程
4. [x] 完成 prd、design、develop 三份文档
5. [x] 技术选型、模块拆分、各模块 Spec

## 工作约定

- **用户强调事项**：见 `docs/emphasis.md` §事项列表，必须遵守。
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
- 尚无代码。测试分层见 `docs/develop.md` §测试；安装、开发、构建、测试、Lint 命令随脚手架任务补充到此处。
