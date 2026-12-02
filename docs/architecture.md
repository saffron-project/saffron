# 架构文档

本文描述 Saffron 的架构：模块边界、依赖关系、插件机制、数据与数据流、文件布局。需求只以 `docs/prd.md` 中的编号引用（如 SV-1），界面与交互见 `docs/design.md`，所用框架与依赖见 `docs/develop.md` §技术选型，测试流程见 `docs/develop.md` §测试。各模块的职责、接口与行为规则以下文列出的 Spec 为准，本文不复述；这里记录模块为什么这样划分、允许怎样互相调用、以及跨模块的设计取舍。

## 总体结构

模块配合图为 `docs/assets/architecture/modules.html`（修改模块职责、模块间调用或 §关键流程 时必须读取并同步修改，修改后按 `docs/emphasis.md` §事项列表 第 6 条在浏览器中检查真实渲染）：图 1、图 2 是本文 §Go 核心模块 与 §前端模块 中主要运行时依赖关系的可视化（`libpath` 等无状态工具包省略），图 3 ~ 图 8 为关键流程的时序。依赖关系以本文文字为准，图只用于核对与理解。

## 依赖约束

后续 MVP 的开发只能按照本文 §Go 核心模块、§前端模块、§共享包与内置插件 中列出的依赖关系进行调用、订阅事件或注册回调；运行时代码的 import 必须与调用方向一致。未列出的模块不得互相 import 运行时代码或直接调用；反向交互只能使用本文与相关 Spec 已定义的事件或注册回调。纯类型 import 只允许指向对方 Spec 已公开的契约类型，不得在编译后保留运行时代码引用。

确需新增依赖、事件或反向调用时，先修改本文、`docs/assets/architecture/modules.html` 与受影响模块的 Spec，审查通过后才能实现。装配根不视为业务调用：`app` 可以构造、注入并关闭全部 Go 服务，前端入口可以装配全部前端模块；这不授权运行期模块越过下表互相调用。测试代码可以替换依赖边界处的实现（如内存 `bridge`、假 `platform`），不得因此绕过模块边界。

| 运行位置 | 内容 | 原因 |
| --- | --- | --- |
| Go 进程 | 文件读写、文件监听、SQLite、钥匙串、网络请求、系统集成、窗口管理 | 文件只能有一个写入者（见 §关键流程）；插件的网络请求绕开 WebView 的 CORS |
| 主窗口主线程 | 界面外壳、命令、编辑器插件、声明式视图渲染 | 编辑器要满足 NF-3，必须直接操作 DOM |
| Web Worker（每个插件一个） | 功能性插件、发布插件的代码 | WKWebView / WebKitGTK 中 iframe 与主页面共用主线程，只有 Worker 能隔离卡死（PL-4） |
| 外置窗口 | 插件视图的另一个渲染端（UI-6） | 插件代码仍在主窗口的 Worker 中运行，外置窗口只渲染与回传操作 |

## Go 核心模块

| 模块 | Spec | 允许的直接依赖 / 调用 | 允许触及的外部资源与反向事件 |
| --- | --- | --- | --- |
| `app` | `docs/specs/core/app.md` | 作为装配根构造、注入并关闭全部 Go 服务；除此以外的运行期业务调用只允许 `plugin`（启动扫描、插件资源）与 Wails 的窗口 / 生命周期 API | 创建与关闭外置窗口；向前端发出 `app:*` 事件 |
| `workspace` | `docs/specs/core/workspace.md` | `platform`（回收站、在文件管理器中显示）、`document`（根目录、路径变化、删除通知）、`libpath` | 读取、监听文章库目录并执行文件 / 文件夹操作；写入非文章资源；向前端发出 `workspace:*` 事件 |
| `document` | `docs/specs/core/document.md` | `libpath` | 读取文章；作为唯一写入者原子写入文章文件；向前端发出 `document:*` 事件 |
| `history` | `docs/specs/core/history.md` | `document` | 无 |
| `settings` | `docs/specs/core/settings.md` | `store` | 向前端发出 `settings:*` 事件 |
| `appstate` | `docs/specs/core/appstate.md` | `store` | 无 |
| `plugin` | `docs/specs/core/plugin.md` | `store` | 内置插件嵌入资源与用户配置目录下的插件文件；向前端发出 `plugin:*` 事件 |
| `netproxy` | `docs/specs/core/netproxy.md` | 无核心服务依赖 | 向平台 API 发 HTTP 请求 |
| `platform` | `docs/specs/core/platform.md` | 无核心服务依赖 | 钥匙串、回收站、剪贴板、浏览器、文件选择框、文件管理器等系统 API |
| `store` | `docs/specs/core/store.md` | 无核心服务依赖 | SQLite |
| `apperr` | `docs/specs/core/apperr.md` | 无 | 错误类型与错误码定义；全部 Go 模块都可以 import |
| `libpath` | `docs/specs/core/workspace.md` §路径 | 无 | 无状态路径校验；只允许 `workspace` 与 `document` import |

上表的「无核心服务依赖」不包括通用的 `apperr`。

前端 `bridge` 只能经 Wails 绑定调用 `app`、`workspace`、`document`、`history`、`settings`、`appstate`、`plugin`、`netproxy`、`platform` 的绑定方法。Go 模块不得 import 或调用前端；Go 到前端的反向通信只能使用上表列出的事件。

划分要点：

- `document` 独立于 `workspace`：文章内容的解析与写入规则（ED-3、ED-4、SV-1、WS-5）是系统中最容易出错的部分，单独成模块并只对 `document` 写入文章文件，其它模块（包括 `history`）都经它写。
- `platform` 集中全部系统 API 调用，其他模块不直接调用操作系统，便于测试替换与三平台核对。
- `store` 是唯一依赖 SQLite 的模块。

## 前端模块

主窗口与外置窗口使用同一份前端构建，按地址参数区分渲染内容；外置窗口不是独立的模块边界，只是 `shell` 管理的另一种渲染模式。

| 模块 | Spec | 允许的直接依赖 / 调用 |
| --- | --- | --- |
| `bridge` | `docs/specs/frontend/bridge.md` | Wails 生成的绑定与事件 API、`@saffron/plugin-api` 的共享类型；不得依赖其他前端模块 |
| `shell` | `docs/specs/frontend/shell.md` | `bridge`、`commands`、`editor-host`、`ui-kit`、`i18n`；加载主题插件提供的 CSS，但不运行主题插件代码 |
| `commands` | `docs/specs/frontend/commands.md` | `bridge`、`ui-kit`、`i18n`；不得依赖 `editor-host` 或 `plugin-host`，打开文章等反向操作只调用 `shell` 注册进来的回调 |
| `editor-host` | `docs/specs/frontend/editor-host.md` | `bridge`、`@saffron/plugin-api` 的编辑器契约；按契约动态加载编辑器插件，不得依赖 `shell` 或 `ui-kit` |
| `plugin-host` | `docs/specs/frontend/plugin-host.md` | `bridge`、`shell`、`commands`、`editor-host`、`@saffron/plugin-api`；创建插件 Worker 并实现 `ctx` |
| `ui-kit` | `docs/specs/frontend/ui-kit.md` | Svelte 与 `@saffron/plugin-api` 的视图类型；不得依赖 `bridge`、`shell`、`commands`、`editor-host` 或 `plugin-host` |
| `i18n` | `docs/specs/frontend/i18n.md` | 无前端模块依赖；只允许纯类型 import `@saffron/plugin-api` 的 `ErrorCode` |

反向调用只允许使用注册时附带的回调：`plugin-host` 把面板、视图、状态项、通知与命令注册到 `shell` / `commands`，用户操作由 `shell` / `commands` 调回这些回调；`shell`、`commands`、`editor-host` 不得 import 或启动 `plugin-host`。编辑器宿主与编辑器插件之间是唯一允许直接双向调用的插件边界，且只能使用 `docs/specs/packages/plugin-api.md` §编辑器插件 定义的契约。Worker 插件不得 import `plugin-host`；`plugin-host` 对 Worker 插件的反向调用只能经 RPC 调用插件注册出来的命令、发布目标、拖放处理等实现对象或回调。

外置窗口只允许使用 `ui-kit` 渲染插件视图，并经 `bridge` 收发 `view:*` 事件；不得在窗口页面中直接运行 Worker 插件或绕过 `plugin-host` 调用 Go 服务。

划分要点：

- `bridge` 是前端与 Go 之间唯一的通道，测试时整体替换为内存实现（`docs/develop.md` §测试）。
- 模块间的反向调用（如 `shell` 需要启动插件）通过注册时附带的回调完成，保持上述依赖单向。

## 共享包与内置插件

| 模块 / 插件 | Spec | 允许的依赖与调用边界 |
| --- | --- | --- |
| `@saffron/plugin-api` | `docs/specs/packages/plugin-api.md` | 只定义插件清单、`ctx`、共享错误、视图节点、编辑器 / 主题 / 发布目标契约与 Worker 端运行时；不得依赖前端模块、Go 模块或 `@saffron/markdown` |
| `@saffron/markdown` | `docs/specs/packages/markdown.md` | 只依赖已确认的 Markdown 处理 npm 包；不得依赖前端模块、Go 模块或 `@saffron/plugin-api` |
| 内置编辑器 | `docs/specs/plugins/editor-default.md` | 实现 `@saffron/plugin-api` 的编辑器契约；可复用 `@saffron/markdown` 的解析结果，序列化按自身 Spec 实现；与核心的运行时交互只通过 `editor-host` 按编辑器契约进行 |
| 浅色主题、深色主题 | `docs/specs/plugins/themes.md` | 不运行代码，只提供清单、CSS 变量与字体资源；由 `shell` 加载 |
| 图片 | `docs/specs/plugins/image.md` | 运行时为 Worker 插件，只能使用 `ctx`；不得直接 import 前端模块或调用 Go 服务 |
| 字数统计 | `docs/specs/plugins/word-count.md` | Worker 插件；只能使用 `ctx`，可使用 `@saffron/markdown` 的字数统计 |
| 便捷发布 | `docs/specs/plugins/quick-publish.md` | Worker 插件；只能使用 `ctx`，不得依赖具体平台发布插件 |
| WordPress | `docs/specs/plugins/wordpress.md` | Worker 插件；只能使用 `ctx`，可使用 `@saffron/markdown` 的解析、转 HTML 与图片引用收集 |
| 复制为富文本 | `docs/specs/plugins/copy-rich-text.md` | Worker 插件；只能使用 `ctx`，可使用 `@saffron/markdown` 的解析与转 HTML |

Worker 插件对 `@saffron/plugin-api` 与 `@saffron/markdown` 的 import 是编译期依赖，发布时必须按 `docs/specs/packages/plugin-api.md` §打包约束 打成单文件；运行期能力边界始终是 `ctx`。第三方插件与内置插件适用同一边界。

## 插件机制

插件的清单、`ctx` API、声明式视图节点、编辑器 / 主题 / 发布目标契约统一定义在 `docs/specs/packages/plugin-api.md`；本节只记录运行方式与设计取舍。

### 按类型的运行方式

| 类型 | 运行位置 | 加载者 |
| --- | --- | --- |
| 功能性、发布 | 独立的 Web Worker | `plugin-host`（`docs/specs/frontend/plugin-host.md`） |
| 编辑器 | 主线程 ES 模块 | `editor-host`（`docs/specs/frontend/editor-host.md`） |
| 主题 | 不运行代码，只提供 CSS 变量与字体 | `shell`（`docs/specs/frontend/shell.md` §主题） |

- 内置插件与第三方插件使用同一套清单和 API；区别只在来源（内置插件打包进程序，见 §文件布局）和 PL-3 中的停用 / 卸载限制。
- 贡献点（命令、侧边栏图标、设置项、发布目标）在插件代码运行前即由核心按清单展示，插件激活时再绑定实现，插件加载不拖慢启动（NF-2）。
- 编辑器插件运行在主线程，第三方编辑器插件卡死时无法按 PL-4 隔离；MVP 只有内置编辑器（ED-7），此限制可接受，以后需要时再评估。

### 声明式视图

插件界面（面板、卡片、表单、对话框、状态项、插件设置页）不由插件直接写 DOM：插件在 Worker 中提交 JSON 视图树，核心用 `ui-kit` 渲染，用户操作回传给插件。选择这种方式（用户确认）是因为：

- Worker 不能操作 DOM，而 iframe 在 WKWebView / WebKitGTK 中与主页面共用主线程，只有这种方式能做到 PL-4。
- 视觉与主题自动符合 `docs/design.md` §设计风格，主题切换覆盖插件界面（PL-5）。
- 同一份视图树可以渲染在插件区或外置窗口（UI-6），窗口之间只需传递 JSON。

代价是插件界面受限于核心提供的节点种类；节点按 MVP 内置插件的需要提供，新增节点需更新 `docs/specs/packages/plugin-api.md` 与 `docs/specs/frontend/ui-kit.md`。

### 发布目标

- 每个平台的发布插件注册发布目标；便捷发布插件只通过 `ctx.publish` 列出与调用发布目标，不依赖具体平台，新装的平台插件无需改动即可加入（PB-2）。
- 发布的输入是一篇文章的路径与当时的内容；发布记录按该路径写入，与之后切换到哪篇文章无关（PH-1）。

### 故障隔离

插件抛出的错误与未捕获异常都归到该插件并通知（D7）；看门狗发现 Worker 卡死时将其终止，写作区与自动保存不受影响（PL-4）。具体规则见 `docs/specs/frontend/plugin-host.md` §故障隔离。

## 数据

### 文章文件

- `document` 是文章文件唯一的写入者（规则见 `docs/specs/core/document.md`）。编辑器插件修改标题等元数据、`history` 追加发布记录，都经 `document` 执行。
- 发布记录存于 front matter 的 `saffron.publish` 列表（结构用户确认），字段见 `docs/specs/core/history.md` §记录格式。
- 原子写入使用同目录下的临时文件 `.<文件名>.saffron-tmp`（SV-1）。临时文件只在写入期间短暂存在；进程在写入中被杀时可能残留，打开文章库时删除，文章列表不显示。这是 NF-5 的唯一例外（用户确认）：同目录才能保证 rename 原子。

### SQLite

数据库 `saffron.db` 位于用户配置目录，保存设置、界面状态、插件注册表与插件键值存储；表结构与迁移规则见 `docs/specs/core/store.md`。SQLite 不保存文章内容与发布记录。快速打开（WS-4）的标题索引只在内存中，NF-2 实测不达标时再考虑持久化。

### 钥匙串

插件的凭据（如 WP-1 的应用密码）经 `ctx.secrets` 存入系统钥匙串，不写入 SQLite 与任何文件；条目命名见 `docs/specs/core/platform.md` §行为。

### 用户配置目录

```text
<UserConfigDir>/Saffron/        # 可用环境变量 SAFFRON_CONFIG_DIR 覆盖，见 docs/specs/core/app.md
├── saffron.db
├── plugins/<id>/        # 从文件夹安装的插件（PL-3）
└── logs/
```

## 关键流程

各流程的时序见 `docs/assets/architecture/modules.html` 图 3 ~ 图 8；各步骤的详细规则在对应模块的 Spec 中。图上表达不了的取舍：

- 冲突检测用「比较后写入」而非文件锁：编辑器保存时声明自己内容所基于的磁盘版本（`baseHash`），`document` 只在版本一致时写入。文件锁在其他程序不配合时无效，而比较在任何情况下都能发现覆盖前的外部修改；代价是比较与写入之间残留一个极小的竞争窗口（已在 `docs/specs/core/document.md` §保存 中明确接受）。
- 有未保存改动的文章切走后不关闭文档监视、不丢失内容（模型见 `docs/specs/frontend/editor-host.md` §脏文章模型），这是发布与退出前保存能对任意文章生效的前提。

## 前后端通信

- 请求 / 响应：Go 服务的绑定方法由 Wails 生成 TS 绑定，前端只在 `bridge` 中引用。Wails 会绑定注册类型的全部导出方法，因此内部方法与绑定适配器分离（`docs/specs/core/app.md` §绑定）。
- 推送分两类，名字不混用：
  - Go → 前端的 Wails 事件，名为 `<模块>:<事件>`，如 `document:external-change`、`document:meta-changed`、`settings:changed`、`plugin:changed`。
  - 前端窗口之间的事件（仍经 Wails 事件传递），名为 `view:<事件>`，定义见 `docs/specs/frontend/plugin-host.md` §视图。
- 插件与核心：插件 Worker 与 `plugin-host` 之间用 `postMessage` RPC（`docs/specs/frontend/plugin-host.md` §RPC 协议）；`plugin-host` 再按需调用 `bridge`。

## 文件布局

```text
saffron/
├── main.go  go.mod  Taskfile.yml  package.json  pnpm-workspace.yaml
├── build/                    # Wails 打包配置与图标
├── internal/
│   ├── app/  workspace/  libpath/  document/  history/  settings/  appstate/
│   ├── plugin/  netproxy/  apperr/
│   ├── platform/             # *_darwin.go / *_windows.go / *_linux.go
│   └── store/                # 含 migrations/
├── frontend/                 # 主窗口与外置窗口
│   ├── bindings/             # wails3 生成，不提交
│   └── src/  bridge/  shell/  commands/  editor-host/  plugin-host/  ui-kit/  i18n/
├── packages/
│   ├── plugin-api/           # @saffron/plugin-api：API 类型与 Worker 端运行时
│   └── markdown/             # 共用的 Markdown 解析、序列化、转 HTML、字数统计规则
├── plugins/                  # 内置插件，构建产物经 go:embed 打包（plugins/embed.go）
│   ├── _shared/              # 内置插件共用的资源，如主题字体
│   ├── editor-default/  theme-light/  theme-dark/  image/  word-count/
│   └── quick-publish/  wordpress/  copy-rich-text/
├── testdata/
│   ├── plugins/              # 每项插件能力一个测试插件（PL-2）
│   └── markdown/             # Markdown 往返语料（ED-3）
├── e2e/                      # Playwright
└── site/                     # 文档站点（Hugo + Hextra），见 `docs/develop.md` §文档
```

- Go 包内的单元测试数据放在各包自己的 `testdata/`；根目录 `testdata/` 只放 Go 与 TS 共用的数据。
- `plugins/*/dist/` 等构建产物不提交；Go 构建前需先构建内置插件（由 Taskfile 编排）。
- 各目录创建时同步加入 `AGENTS.md` §文件索引（`docs/emphasis.md` §事项列表 第 1、2 条），模块 Spec 放在 `docs/specs/`。

## 待验证

以下问题先做 spike（做法见 `docs/develop.md` §Spike 任务），结论写回本节，并补全受影响的模块 Spec（`docs/specs/index.md`）。执行顺序：SP-1 →（SP-2、SP-3、SP-4、SP-5、SP-6 可并行）→ 全部通过后才开始脚手架与实现任务；任一 spike 失败时回到本文档修改对应决策，再复审。

| 编号 | 问题 | 通过标准 |
| --- | --- | --- |
| SP-1 | 编辑器内核：ProseMirror（配 remark）与 CodeMirror 6 实时预览二选一 | **已通过，选择 ProseMirror**；验证方法、实测数据与限制见本节下「SP-1 结论」，实现约束见 `docs/specs/plugins/editor-default.md` §实现 |
| SP-2 | Wails server 构建能否承载端到端测试 | 绑定调用与事件在浏览器中可用，Playwright 可驱动真实 Go 后端 |
| SP-3 | 原生能力：回收站、HTML 剪贴板、在文件管理器中选中文件 | 三个平台各有可用实现，确定是自写还是引入依赖 |
| SP-4 | 退出前保存：Wails v3 能否拦截主窗口关闭并等待前端保存完成 | 三个平台上，点关闭按钮与 `Mod+Q` 两条路径都能按 `docs/specs/core/app.md` §退出 的状态机完成：首次关闭被取消、前端保存完成后才真正退出 |
| SP-5 | 顶栏：前端绘制顶栏（`docs/design.md` §全局交互）的同时保留各平台的系统窗口控制按钮 | 三个平台逐一验证：顶栏空白处可拖动窗口、双击切换最大化；最小化 / 最大化 / 关闭按钮存在且样式与各平台原生应用一致（macOS 为左上角红绿灯，Windows 为右上角三键）；按钮点击效果正确 |
| SP-6 | 插件运行环境：三平台 WebView 中 module Worker、`crypto.subtle`、粘贴的文件对象、跨窗口事件是否可用（PL-4、UI-6 的前提） | 在真实 Wails 壳中验证：`new Worker('/plugins/<id>/x.js', { type: 'module' })` 能加载资源路由提供的文件；`crypto.subtle` 可用（否则评估退化方案）；粘贴事件携带 `File` 对象；两个窗口能互收 Wails 事件。任一失败时改用 blob Worker 或内联运行时后重验 |

### SP-1 结论

结论：选择 ProseMirror，不需要 fork 内核即可实现块级原文保留。spike 代码已从最终文档状态删除，保留在本分支 `Prototype editor kernel candidates` 提交中；本机 macOS WKWebView 实测输出保留为同一提交中的 `spikes/editor-kernel/results.webkit.json`。

验证覆盖：标题、粗体、列表、代码块、表格的 Markdown 输入与快捷键原型；表格增删行列；5 份 Markdown 语料不编辑时逐字节往返；原样块可编辑；约 10 万字文档末尾与中部连续输入。实测按 10 次连续输入事务为一批取平均，表中为该批平均值的 median / p95 / max；不是像素合成耗时：

| 候选 | 末尾 median / p95 / max | 中部 median / p95 / max | 结论 |
| --- | --- | --- | --- |
| ProseMirror | 0.5 / 0.6 / 4.2 ms | 0.6 / 0.7 / 3.0 ms | 即使再加一帧渲染时间也显著低于 NF-3 的 50 ms |
| CodeMirror 6 | 2.9 / 3.2 / 3.7 ms | 2.9 / 3.0 / 3.0 ms | 同样低于 NF-3；数值受 spike 中朴素全量表格扫描影响，不作为否决依据 |

选择依据：CodeMirror 的源码模型使未编辑原文保留很直接，但表格等结构化所见即所得编辑需要在源码、装饰、控件和光标映射之外再实现一层；spike 中跨行表格预览装饰与行内装饰组合不能稳定工作，原型只能保留源码式表格。ProseMirror 的结构化文档模型直接支持表格行列与单元格编辑、输入规则、标记和撤销历史；通过在块节点上保留 `raw` 与块间空行也能满足 ED-3，不需要 fork。性能不是选择 ProseMirror 的唯一依据，但实测没有构成否决项。

限制：spike 是能力原型，不是最终编辑器；列表、嵌套结构、行内解析、IME 与完整表格交互仍需在实现任务中按 Spec 完成。性能数字来自本机 WKWebView 与程序化输入事务，不是逐键人工输入或像素合成测量；正式发布前仍按 NF-3 在真实 Wails WebView 做手工验证。

## 待确认问题

- `site/` 文档站部署托管位置（`docs/develop.md` §文档）。
