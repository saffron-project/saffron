# 模块 Spec 索引

每个模块一份 Spec，定义该模块的接口、事件、行为规则、错误与测试。模块的划分与相互依赖见 `docs/architecture.md`；实现与审查必须遵守 `docs/architecture.md` §依赖约束，不得仅以技术上可访问为理由跨模块调用。需求只以 `docs/prd.md` 的编号引用，界面以 `docs/design.md` 的界面编号引用，不复述。引用章节时用唯一编号或前缀即可（如 `§C1` 指向「C1 发布历史面板」）。

## 约定

- 结构：职责 → 接口 → 事件 → 行为 → 错误 → 测试 → 待定；没有内容的小节省略。
- 接口用代码语言书写（Go 签名或 TypeScript 类型），是实现时的约束；实现中的命名差异需同步回 Spec。
- 路径：前后端之间传递的文章与文件路径一律为文章库内的相对路径，以 `/` 分隔，不以 `/` 开头。
- 事件名为 `<模块>:<事件>`，由产生事件的模块的 Spec 定义。
- 错误码由 `docs/specs/core/apperr.md` 统一定义。
- 测试小节列出必须有的用例；对应 PRD 验收标准的用例标出编号。

## Go 核心（`internal/`）

| Spec | 模块 | 何时必须读取 |
| --- | --- | --- |
| `docs/specs/core/apperr.md` | `apperr` 错误码 | 新增错误码，或前后端处理错误时 |
| `docs/specs/core/app.md` | `app` 装配、窗口、生命周期 | 修改启动 / 退出流程、窗口、资源路由或配置目录时 |
| `docs/specs/core/store.md` | `store` SQLite 与迁移 | 修改表结构、新增迁移或访问数据库时 |
| `docs/specs/core/settings.md` | `settings` 设置 | 新增核心设置项或修改设置读写时 |
| `docs/specs/core/proxyconfig.md` | `proxyconfig` 代理配置解析 | 修改代理配置格式、优先级或绕过规则时 |
| `docs/specs/core/appstate.md` | `appstate` 界面状态 | 新增需在重启后保持的状态时 |
| `docs/specs/core/workspace.md` | `workspace` 文章库、`libpath` 路径校验 | 修改文章库打开、目录树、文件操作、监听、标题索引或路径校验时 |
| `docs/specs/core/document.md` | `document` 文章读写 | 修改文章读取、保存、front matter 合成或冲突处理时 |
| `docs/specs/core/history.md` | `history` 发布记录 | 修改发布记录格式或读写时 |
| `docs/specs/core/plugin.md` | `plugin` 插件管理 | 修改插件扫描、安装、启停、卸载或插件资源服务时 |
| `docs/specs/core/netproxy.md` | `netproxy` 网络代理 | 修改插件网络请求时 |
| `docs/specs/core/market.md` | `market` 插件市场 | 修改插件索引、插件包下载与校验、从 URL 安装或插件更新时 |
| `docs/specs/core/platform.md` | `platform` 系统集成 | 修改钥匙串、回收站、剪贴板、对话框等系统能力时 |

## 前端（`frontend/src/`）

| Spec | 模块 | 何时必须读取 |
| --- | --- | --- |
| `docs/specs/frontend/bridge.md` | `bridge` 前后端通信 | 调用 Go 服务、订阅事件或编写内存后端时 |
| `docs/specs/frontend/shell.md` | `shell` 界面外壳 | 修改布局、侧边栏、文章列表、插件区、底栏、设置页、通知或发布历史面板时 |
| `docs/specs/frontend/commands.md` | `commands` 命令与快捷键 | 新增命令、快捷键，或修改命令面板 / 快速打开时 |
| `docs/specs/frontend/editor-host.md` | `editor-host` 编辑器宿主 | 修改文章打开 / 切换、自动保存、冲突提示或编辑器切换时 |
| `docs/specs/frontend/plugin-host.md` | `plugin-host` 插件宿主 | 修改插件加载、RPC、看门狗、贡献点注册或 `ctx` 的实现时 |
| `docs/specs/frontend/ui-kit.md` | `ui-kit` 组件与视图渲染 | 新增组件、视图节点或主题变量时 |
| `docs/specs/frontend/i18n.md` | `i18n` 界面文案 | 新增界面文案或错误提示时 |

## 共享包（`packages/`）

| Spec | 模块 | 何时必须读取 |
| --- | --- | --- |
| `docs/specs/packages/plugin-api.md` | `@saffron/plugin-api` 插件清单与 API | 编写插件，或修改清单字段、`ctx` API、视图节点、编辑器 / 主题 / 发布目标契约时 |
| `docs/specs/packages/markdown.md` | `@saffron/markdown` Markdown 处理 | 修改 Markdown 解析、转 HTML 或字数统计时 |

## 内置插件（`plugins/`）

| Spec | 插件 | 何时必须读取 |
| --- | --- | --- |
| `docs/specs/plugins/editor-default.md` | 内置编辑器 | 修改内置编辑器的行为、快捷键或 Markdown 往返时 |
| `docs/specs/plugins/themes.md` | 浅色主题、深色主题 | 修改主题取值或字体打包时 |
| `docs/specs/plugins/image.md` | 图片 | 修改图片插入与保存时 |
| `docs/specs/plugins/word-count.md` | 字数统计 | 修改字数显示时 |
| `docs/specs/plugins/quick-publish.md` | 便捷发布 | 修改发布卡片、一键发布或外置窗口切换时 |
| `docs/specs/plugins/copy-rich-text.md` | url 发布 | 修改富文本复制或发布 URL 时 |
