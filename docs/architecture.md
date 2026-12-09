# 架构文档

本文描述 Saffron 的架构：模块边界、依赖关系、插件机制、数据与数据流、文件布局。需求只以 `docs/prd.md` 中的编号引用（如 SV-1），界面与交互见 `docs/design.md`，所用框架与依赖见 `docs/develop.md` §技术选型，测试流程见 `docs/develop.md` §测试。各模块的职责、接口与行为规则以下文列出的 Spec 为准，本文不复述；这里记录模块为什么这样划分、允许怎样互相调用、以及跨模块的设计取舍。

## 总体结构

模块配合图为 `docs/assets/architecture/modules.html`（修改模块职责、模块间调用或 §关键流程 时必须读取并同步修改，修改后按 `docs/emphasis.md` §事项列表 第 6 条在浏览器中检查真实渲染）：图 1、图 2 是本文 §Go 核心模块 与 §前端模块 中主要运行时依赖关系的可视化（`libpath` 等无状态工具包省略），图 3 ~ 图 9 为关键流程的时序。依赖关系以本文文字为准，图只用于核对与理解。

## 依赖约束

后续 MVP 的开发只能按照本文 §Go 核心模块、§前端模块、§共享包与内置插件 中列出的依赖关系进行调用、订阅事件或注册回调；运行时代码的 import 必须与调用方向一致。未列出的模块不得互相 import 运行时代码或直接调用；反向交互只能使用本文与相关 Spec 已定义的事件或注册回调。纯类型 import 只允许指向对方 Spec 已公开的契约类型，不得在编译后保留运行时代码引用。

确需新增依赖、事件或反向调用时，先修改本文、`docs/assets/architecture/modules.html` 与受影响模块的 Spec，审查通过后才能实现。装配根不视为业务调用：`app` 可以构造、注入并关闭全部 Go 服务，前端入口可以装配全部前端模块；这不授权运行期模块越过下表互相调用。测试代码可以替换依赖边界处的实现（如内存 `bridge`、假 `platform`），不得因此绕过模块边界。

| 运行位置 | 内容 | 原因 |
| --- | --- | --- |
| Go 进程 | 文件读写、文件监听、SQLite、钥匙串、网络请求（含插件市场的索引与插件包下载）、系统集成、窗口管理 | 文件只能有一个写入者（见 §关键流程）；插件的网络请求绕开 WebView 的 CORS |
| 主窗口主线程 | 界面外壳、命令、编辑器插件、声明式视图渲染 | 编辑器要满足 NF-3，必须直接操作 DOM |
| Web Worker（每个插件一个） | 功能性插件、发布插件的代码 | WKWebView / WebKitGTK 中 iframe 与主页面共用主线程，只有 Worker 能隔离卡死（PL-4） |
| 外置窗口 | 插件视图的另一个渲染端（UI-6） | 插件代码仍在主窗口的 Worker 中运行，外置窗口只渲染与回传操作 |

## Go 核心模块

| 模块 | Spec | 允许的直接依赖 / 调用 | 允许触及的外部资源与反向事件 |
| --- | --- | --- | --- |
| `app` | `docs/specs/core/app.md` | 作为装配根构造、注入并关闭全部 Go 服务；除此以外的运行期业务调用只允许 `plugin`（启动扫描、插件资源）与 Wails 的窗口 / 生命周期 API；`--devtools` 的原生 WebView 调试能力经 `platform` | 创建与关闭外置窗口；向前端发出 `app:*` 事件 |
| `workspace` | `docs/specs/core/workspace.md` | `platform`（回收站、在文件管理器中显示）、`document`（根目录、标题提取、文章库变更锁、路径变化、删除通知）、`libpath` | 读取、监听文章库目录并执行文件 / 文件夹操作；写入非文章资源；向前端发出 `workspace:*` 事件 |
| `document` | `docs/specs/core/document.md` | `libpath` | 读取文章；作为唯一写入者原子写入文章文件；向前端发出 `document:*` 事件 |
| `history` | `docs/specs/core/history.md` | `document` | 无 |
| `settings` | `docs/specs/core/settings.md` | `store`、`proxyconfig` | 向前端发出 `settings:*` 事件 |
| `appstate` | `docs/specs/core/appstate.md` | `store` | 无 |
| `plugin` | `docs/specs/core/plugin.md` | `store` | 内置插件嵌入资源与用户配置目录下的插件文件；向前端发出 `plugin:*` 事件；不得发网络请求，不得依赖 `market` |
| `market` | `docs/specs/core/market.md` | `plugin`（服务方法只限 `List`、`InstallStaged`、`SetOrigin`、`APIVersion`；另可使用纯函数 `ValidateManifest` 在下载边界预检清单） | 向插件索引、GitHub API 与插件包地址发 HTTPS 请求；读写 `<配置目录>/market/`；向前端发出 `market:*` 事件；不得直接写插件目录、`plugins` 表或调用 `store` |
| `netproxy` | `docs/specs/core/netproxy.md` | `proxyconfig`；`settings` 只以装配根注入的 `SettingsReader` 接口读取当前代理设置 | 向平台 API 发 HTTP 请求 |
| `proxyconfig` | `docs/specs/core/proxyconfig.md` | 无 | 无；纯代理配置解析与匹配 |
| `platform` | `docs/specs/core/platform.md` | 无核心服务依赖 | 钥匙串、回收站、剪贴板、浏览器、文件选择框、文件管理器、WebView 开发者工具等系统 API |
| `store` | `docs/specs/core/store.md` | 无核心服务依赖 | SQLite |
| `apperr` | `docs/specs/core/apperr.md` | 无 | 错误类型与错误码定义；全部 Go 模块都可以 import |
| `libpath` | `docs/specs/core/workspace.md` §路径 | 无 | 无状态路径校验；只允许 `workspace` 与 `document` import |

上表的「无核心服务依赖」不包括通用的 `apperr`。

前端 `bridge` 只能经 Wails 绑定调用 `app`、`workspace`、`document`、`history`、`settings`、`appstate`、`plugin`、`netproxy`、`market`、`platform` 的绑定方法。Go 模块不得 import 或调用前端；Go 到前端的反向通信只能使用上表列出的事件。

划分要点：

- `document` 独立于 `workspace`：文章内容的解析与写入规则（ED-3、ED-4、SV-1、WS-5）是系统中最容易出错的部分，单独成模块并只对 `document` 写入文章文件，其它模块（包括 `history`）都经它写。
- `platform` 集中全部系统 API 调用，其他模块不直接调用操作系统，便于测试替换与三平台核对。
- `store` 是唯一依赖 SQLite 的模块。
- `market` 独立于 `plugin`：联网、下载、校验与解压是不可信输入的处理边界，放在单独模块中；`plugin` 保持离线，仍是插件目录与 `plugins` 表的唯一写入者，市场安装与文件夹安装共用同一套校验与原子切换（§插件市场）。`market` 不复用 `netproxy` 的请求执行服务：`netproxy` 是插件 `ctx.net.fetch` 的后端，按插件归属记录日志、不限制目标地址；市场请求属于核心，目标只有插件索引、GitHub 与插件包地址，并且需要流式校验大小与 SHA-256。装配根只把 `netproxy` 构造的动态代理 transport 注入 `market` 与应用 updater，使核心网络请求共享全局代理解析，不共享市场以外的请求逻辑。

## 前端模块

主窗口与外置窗口使用同一份前端构建，按地址参数区分渲染内容；外置窗口不是独立的模块边界，只是 `shell` 管理的另一种渲染模式。

| 模块 | Spec | 允许的直接依赖 / 调用 |
| --- | --- | --- |
| `bridge` | `docs/specs/frontend/bridge.md` | Wails 生成的绑定与事件 API、`@saffron/plugin-api` 的共享类型；不得依赖其他前端模块 |
| `shell` | `docs/specs/frontend/shell.md` | `bridge`、`commands`、`editor-host`、`ui-kit`、`i18n`；加载主题插件提供的 CSS，但不运行主题插件代码；插件市场界面（E2、E4、E5、D8、D9）只经 `bridge` 的 `market` 与 `plugin` 绑定，不得调用 `plugin-host`；渲染插件 README 时可使用 `@saffron/markdown`（只限 `parse` 与 `toHtml(…, { untrusted: true })`） |
| `commands` | `docs/specs/frontend/commands.md` | `bridge`、`ui-kit`、`i18n`；不得依赖 `editor-host` 或 `plugin-host`，打开文章等反向操作只调用 `shell` 注册进来的回调 |
| `editor-host` | `docs/specs/frontend/editor-host.md` | `bridge`、`@saffron/plugin-api` 的编辑器契约；按契约动态加载编辑器插件，不得依赖 `shell` 或 `ui-kit` |
| `plugin-host` | `docs/specs/frontend/plugin-host.md` | `bridge`、`shell`、`commands`、`editor-host`、`i18n`、`@saffron/plugin-api`；创建插件 Worker 并实现 `ctx` |
| `ui-kit` | `docs/specs/frontend/ui-kit.md` | Svelte 与 `@saffron/plugin-api` 的视图类型；不得依赖 `bridge`、`shell`、`commands`、`editor-host` 或 `plugin-host` |
| `i18n` | `docs/specs/frontend/i18n.md` | 无前端模块依赖；只允许纯类型 import `@saffron/plugin-api` 的 `ErrorCode` / `ErrorParams` |

反向调用只允许使用注册时附带的回调：`plugin-host` 把面板、视图、状态项、通知与命令注册到 `shell` / `commands`，用户操作由 `shell` / `commands` 调回这些回调；`shell`、`commands`、`editor-host` 不得 import 或启动 `plugin-host`。编辑器宿主与编辑器插件之间是唯一允许直接双向调用的插件边界，且只能使用 `docs/specs/packages/plugin-api.md` §编辑器插件 定义的契约。Worker 插件不得 import `plugin-host`；`plugin-host` 对 Worker 插件的反向调用只能经 RPC 调用插件注册出来的命令、发布目标、拖放处理等实现对象或回调。

外置窗口只允许使用 `ui-kit` 渲染插件视图，并经 `bridge` 收发 `view:*` 事件；不得在窗口页面中直接运行 Worker 插件或绕过 `plugin-host` 调用 Go 服务；唯一例外是窗口生命周期所需的 `app.closePluginWindow`（如 `[回到插件区]`）。

划分要点：

- `bridge` 是前端与 Go 之间唯一的通道，测试时整体替换为内存实现（`docs/develop.md` §测试）。
- 模块间的反向调用（如 `shell` 需要启动插件）通过注册时附带的回调完成，保持上述依赖单向。

## 共享包与内置插件

| 模块 / 插件 | Spec | 允许的依赖与调用边界 |
| --- | --- | --- |
| `@saffron/plugin-api` | `docs/specs/packages/plugin-api.md` | 只定义插件清单、`ctx`、共享错误、视图节点、编辑器 / 主题 / 发布目标契约与 Worker 端运行时；不得依赖前端模块、Go 模块或 `@saffron/markdown` |
| `@saffron/markdown` | `docs/specs/packages/markdown.md` | 只依赖已确认的 Markdown 处理 npm 包；不得依赖前端模块、Go 模块或 `@saffron/plugin-api`；前端模块中只有 `shell` 可以 import（插件 README，MK-3） |
| 内置编辑器 | `docs/specs/plugins/editor-default.md` | 实现 `@saffron/plugin-api` 的编辑器契约；可复用 `@saffron/markdown` 的解析结果，序列化按自身 Spec 实现；与核心的运行时交互只通过 `editor-host` 按编辑器契约进行 |
| 浅色主题、深色主题 | `docs/specs/plugins/themes.md` | 不运行代码，只提供清单、CSS 变量与字体资源；由 `shell` 加载 |
| 图片 | `docs/specs/plugins/image.md` | 运行时为 Worker 插件，只能使用 `ctx`；不得直接 import 前端模块或调用 Go 服务 |
| 字数统计 | `docs/specs/plugins/word-count.md` | Worker 插件；只能使用 `ctx`，可使用 `@saffron/markdown` 的字数统计 |
| 便捷发布 | `docs/specs/plugins/quick-publish.md` | Worker 插件；只能使用 `ctx`，不得依赖具体平台发布插件 |
| url 发布 | `docs/specs/plugins/copy-rich-text.md` | Worker 插件；只能使用 `ctx`，可使用 `@saffron/markdown` 的解析与转 HTML |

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
- 编辑器插件运行在主线程，第三方编辑器插件卡死时无法隔离；因此 PRD 的 PL-4 验收范围明确限于 Worker 插件，编辑器卡死属于 MVP 已知限制。

### 声明式视图

插件界面（面板、卡片、表单、对话框、状态项、插件设置页）不由插件直接写 DOM：插件在 Worker 中提交 JSON 视图树，核心用 `ui-kit` 渲染，用户操作回传给插件。选择这种方式（用户确认）是因为：

- Worker 不能操作 DOM，而 iframe 在 WKWebView / WebKitGTK 中与主页面共用主线程，只有这种方式能做到 PL-4。
- 视觉与主题自动符合 `docs/design.md` §设计风格，主题切换覆盖插件界面（PL-5）。
- 同一份视图树可以渲染在插件区或外置窗口（UI-6），窗口之间只需传递 JSON。

代价是插件界面受限于核心提供的节点种类；节点按 MVP 内置插件的需要提供，新增节点需更新 `docs/specs/packages/plugin-api.md` 与 `docs/specs/frontend/ui-kit.md`。

### 发布目标

- 每个平台的发布插件注册发布目标；便捷发布插件只通过 `ctx.publish` 列出与调用发布目标，不依赖具体平台，新装的平台插件无需改动即可加入（PB-2）。宿主按 `(targetId, accountId, path)` 串行化发布，避免并发流程都先读到「无记录」再重复创建远端文章。
- 发布的输入是一篇文章的路径与当时的内容；发布记录按该路径写入，与之后切换到哪篇文章无关（PH-1）。

### 插件市场

需求见 `docs/prd.md` §插件市场，模块规则见 `docs/specs/core/market.md`。

- 数据源只有一份插件索引，由独立的插件索引仓库 CI 从各插件仓库的 GitHub Release 生成（MK-9）。官方 / 社区由 CI 按仓库 owner 计算，客户端不信任插件自报。客户端信任 https 与索引中的 SHA-256：插件包无论来自哪里，都先下载到 `<配置目录>/market/staging/`，校验大小、SHA-256、zip 路径与清单后再交给 `plugin`。
- 安装链路：`shell` → `bridge` → `market`（下载、校验、解压）→ `plugin.InstallStaged`（清单校验、`.installing` / `.backup` 原子切换、写来源）→ `plugin:changed` → `plugin-host` / `editor-host` / `shell` 按版本变化重载（图 9）。安装与更新不需要重启，沿用插件资源 URL 上的 `?v=<插件版本>` 与 `Cache-Control: no-store`。
- 插件 README 由 CI 改写为绝对地址后托管，`market` 只下载原文；前端以 `@saffron/markdown` 的不可信模式渲染（丢弃原始 HTML、限制链接与图片协议），不引入额外的 HTML 清洗依赖。
- 风险提示（MK-12）是纯界面行为，由 `shell` 在调用 `market` 前显示，不进入 Go 模块。
- 从 URL 安装分「预览」与「安装」两步，用一次性 token 绑定暂存的同一个包，保证用户确认的内容就是被安装的内容（MK-5）。
- 内置插件不参与插件市场：版本号即应用版本，只随应用升级（MK-1）。
- 插件的权限与沙箱仍不在范围内，只做 MK-12 的安装前提示；市场安装的插件与文件夹安装的插件运行在同一边界（§共享包与内置插件 末段）。

### 故障隔离

插件抛出的错误与未捕获异常都归到该插件并通知（D7）；看门狗发现 Worker 卡死时将其终止，写作区与自动保存不受影响（PL-4）。具体规则见 `docs/specs/frontend/plugin-host.md` §故障隔离。命令可用状态采用 Worker 推送、宿主缓存的模型；宿主不能同步调用 Worker 求值。

## 数据

### 文章文件

- `document` 是文章文件唯一的写入者（规则见 `docs/specs/core/document.md`）。编辑器插件修改标题等元数据、`history` 追加发布记录，都经 `document` 执行；`workspace` 的结构变更与资源写入使用 `document` 的文章库变更锁，避免在重命名或回收时在旧路径复活文章。
- 发布记录存于 front matter 的 `saffron.publish` 列表（结构用户确认），字段见 `docs/specs/core/history.md` §记录格式。
- 原子写入使用同目录下的临时文件 `.<文件名>.saffron-tmp`（SV-1）。临时文件只在写入期间短暂存在；进程在写入中被杀时可能残留，打开文章库时删除，文章列表不显示。这是 NF-5 的唯一例外（用户确认）：同目录才能保证 rename 原子。

### SQLite

数据库 `saffron.db` 位于用户配置目录，保存设置、界面状态、插件注册表与插件键值存储；表结构与迁移规则见 `docs/specs/core/store.md`。SQLite 不保存文章内容与发布记录。快速打开（WS-4）的标题索引只在内存中，标题提取复用 `document` 的 front matter 解析；NF-2 实测不达标时再考虑持久化。插件键值顶层 `null` 不允许，以便区分「不存在」与已存储值，单个值不超过 1 MB。

### 钥匙串

插件的凭据（如 WP-1 的应用密码）经 `ctx.secrets` 存入系统钥匙串，不写入 SQLite 与任何文件；条目命名见 `docs/specs/core/platform.md` §行为。

### 用户配置目录

```text
<UserConfigDir>/Saffron/        # 可用环境变量 SAFFRON_CONFIG_DIR 覆盖，见 docs/specs/core/app.md
├── saffron.db
├── plugins/<id>/        # 已安装插件：文件夹、插件市场与 URL 安装（PL-3、MK-4、MK-5）
├── market/              # 插件市场：index.json（插件索引缓存）、state.json（更新检查状态）、staging/（下载与解压暂存，启动时清空）
└── logs/
```

## 关键流程

各流程的时序见 `docs/assets/architecture/modules.html` 图 3 ~ 图 9；各步骤的详细规则在对应模块的 Spec 中。图上表达不了的取舍：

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
│   ├── plugin/  market/  netproxy/  proxyconfig/  apperr/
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
│   └── quick-publish/  copy-rich-text/
├── testdata/
│   ├── plugins/              # 每项插件能力一个测试插件（PL-2）
│   └── markdown/             # Markdown 往返语料（ED-3）
└── site/                     # 文档站点（Hugo + Hextra），见 `docs/develop.md` §文档
```

- Go 包内的单元测试数据放在各包自己的 `testdata/`；根目录 `testdata/` 只放 Go 与 TS 共用的数据。
- `plugins/*/dist/` 等构建产物不提交；Go 构建前需先构建内置插件（由 Taskfile 编排）。
- 各目录创建时同步加入 `AGENTS.md` §文件索引（`docs/emphasis.md` §事项列表 第 1、2 条），模块 Spec 放在 `docs/specs/`。

## 应用更新

应用内更新使用 Wails v3.1.0 内置 `app.Updater`，不新增第三方更新框架，也不自研下载、验签、暂存、替换、回滚或重启逻辑。更新能力装配在 `app` 模块：构建时注入当前版本与更新公钥；运行时仅在支持替换自身文件的安装形态中初始化 updater。更新界面属于前端 `shell`，updater 只以 `WindowNone` 无窗口模式运行。

更新通道分为 stable 与 nightly，通道与自定义更新源存于 `settings` 的 `update.source`（结构见 `docs/specs/core/settings.md` §更新源）。`app` 内的动态 endpoint adapter 在每次检查时读取该设置并构造 Wails `endpoint` provider，按 Wails Update Manifest 协议读取 manifest，因此切换通道或来源不需要重启。stable 默认源为 GitHub Release 最新稳定版中的 `update.json`；nightly 默认源为固定 `nightly` rolling prerelease 中的 `update.json`；自定义源使用用户填写的 manifest URL。更新载荷的签名 trust root 不随来源改变。

Release 同时为自动更新发布专用载荷：Windows 为只含一个顶层 `saffron.exe` 的 zip，macOS 为只含一个顶层 `Saffron.app` 的 zip，Linux 为 AppImage 文件本身；NSIS 安装器、DMG、DEB 与 RPM 不进入更新 manifest。stable manifest 使用按版本命名的载荷；nightly feed 使用固定文件名，避免固定 rolling release 积累历史资产。Linux 只有运行自 AppImage（存在 `APPIMAGE` 环境变量）时启用应用内更新；DEB / RPM 与其他直接运行二进制的形态只提示打开发布页。

每个更新载荷的 SHA-256 digest 与 Ed25519 签名写入 `update.json`。stable manifest 的 channel 为 `stable`，nightly manifest 的 channel 为 `nightly`；客户端按所选 channel 请求 manifest，并拒绝声明了不同非空 channel 的 manifest。更新私钥只存于 GitHub Actions secret；公钥在构建时注入二进制并由 `updater.Config.PublicKey` 固定为唯一信任根，因此无签名或签名错误的更新会被拒绝，自定义更新源也不能替换 trust root。`Restart` 复用应用正常退出流程，先完成 SV-1 的退出前保存，再由 updater helper 替换文件并重启；helper 失败时由 Wails updater 回滚。

## 架构验证

下列问题已按 spike 流程验证（做法见 `docs/develop.md` §Spike 任务），结论写回本节，并补全受影响的模块 Spec（`docs/specs/index.md`）。SP-5 的统一顶栏假设未成立，已按平台调整；SP-6 的真实系统粘贴仍有一个与模块边界无关的残留验证项。该残留不改变插件 Worker、跨窗口事件或 Web Crypto 架构，因此不阻塞脚手架与基础模块；但它阻塞 IMG-1「粘贴图片」验收，必须在图片粘贴实现任务中用真实用户粘贴补验。若补验失败，再为 `editor-host` / `platform` 增加原生剪贴板读取通道并重新审查。后续新增架构疑问时仍先做 spike，任一影响模块边界的 spike 失败时回到本文档修改对应决策，再复审。

| 编号 | 问题 | 结论 |
| --- | --- | --- |
| SP-1 | 编辑器内核：ProseMirror（配 remark）与 CodeMirror 6 实时预览二选一 | **已通过，选择 ProseMirror**；验证方法、实测数据与限制见本节下「SP-1 结论」，实现约束见 `docs/specs/plugins/editor-default.md` §实现 |
| SP-2 | Wails server 构建能否承载端到端测试 | **已通过**；三平台验证见本节下「SP-2 ~ SP-6 结论」 |
| SP-3 | 原生能力：回收站、HTML 剪贴板、在文件管理器中选中文件 | **已通过**；三平台均自写窄平台实现，不新增依赖；实现选择见本节下「SP-2 ~ SP-6 结论」 |
| SP-4 | 退出前保存：Wails v3 能否拦截主窗口关闭并等待前端保存完成 | **已通过**；必须使用窗口关闭钩子与 `ShouldQuit` 双层状态机，见本节下「SP-2 ~ SP-6 结论」 |
| SP-5 | 顶栏：前端绘制顶栏（`docs/design.md` §全局交互）的同时保留各平台的系统窗口控制按钮 | **原三平台统一方案未通过，架构已调整**：macOS / Windows 可行；Linux 无法在同一区域同时自绘顶栏并保留系统按钮，改用系统标题栏加下方前端顶栏，见本节下「SP-2 ~ SP-6 结论」 |
| SP-6 | 插件运行环境：三平台 WebView 中 module Worker、`crypto.subtle`、粘贴的文件对象、跨窗口事件是否可用（PL-4、UI-6 的前提） | **除真实系统粘贴补验外通过**：资源路由提供的 module Worker、`crypto.subtle`、跨窗口事件在三平台真实 Wails 壳中通过；粘贴文件只完成 DOM 级验证，IMG-1 实现任务必须补做真实用户粘贴验证，见本节下「SP-2 ~ SP-6 结论」 |

### SP-1 结论

结论：选择 ProseMirror，不需要 fork 内核即可实现块级原文保留。spike 代码已从最终文档状态删除，保留在本分支 `Prototype editor kernel candidates` 提交中；本机 macOS WKWebView 实测输出保留为同一提交中的 `spikes/editor-kernel/results.webkit.json`。

验证覆盖：标题、粗体、列表、代码块、表格的 Markdown 输入与快捷键原型；表格增删行列；5 份 Markdown 语料不编辑时逐字节往返；原样块可编辑；约 10 万字文档末尾与中部连续输入。实测按 10 次连续输入事务为一批取平均，表中为该批平均值的 median / p95 / max；不是像素合成耗时：

| 候选 | 末尾 median / p95 / max | 中部 median / p95 / max | 结论 |
| --- | --- | --- | --- |
| ProseMirror | 0.5 / 0.6 / 4.2 ms | 0.6 / 0.7 / 3.0 ms | 即使再加一帧渲染时间也显著低于 NF-3 的 50 ms |
| CodeMirror 6 | 2.9 / 3.2 / 3.7 ms | 2.9 / 3.0 / 3.0 ms | 同样低于 NF-3；数值受 spike 中朴素全量表格扫描影响，不作为否决依据 |

选择依据：CodeMirror 的源码模型使未编辑原文保留很直接，但表格等结构化所见即所得编辑需要在源码、装饰、控件和光标映射之外再实现一层；spike 中跨行表格预览装饰与行内装饰组合不能稳定工作，原型只能保留源码式表格。ProseMirror 的结构化文档模型直接支持表格行列与单元格编辑、输入规则、标记和撤销历史；通过在块节点上保留 `raw` 与块间空行也能满足 ED-3，不需要 fork。性能不是选择 ProseMirror 的唯一依据，但实测没有构成否决项。

限制：spike 是能力原型，不是最终编辑器；列表、嵌套结构、行内解析、IME 与完整表格交互仍需在实现任务中按 Spec 完成。性能数字来自本机 WKWebView 与程序化输入事务，不是逐键人工输入或像素合成测量；正式发布前仍按 NF-3 在真实 Wails WebView 做手工验证。

### SP-2 ~ SP-6 结论

三平台验证使用临时 `spikes/wails-spikes/` 与临时 workflow 执行，验证后按 spike 流程删除。最终 spike 代码的 GitHub Actions run `46879676596`（`https://github.com/laiaqwq/saffron/actions/runs/46879676596`）中，Windows / Linux 全部 job、macOS server 与 desktop runtime job 通过；macOS SP-3 job 因 GitHub runner 容量未完成，但该 job 覆盖的 macOS 原生实现自 run `46872289772`（`https://github.com/laiaqwq/saffron/actions/runs/46872289772`）通过后未被修改，后续只改 Linux fallback 与前端 spike harness。macOS 本机另验证了真实关闭与退出路径，以及最终 SP-6 的资源路由 Worker 与跨窗口事件。临时实现不是生产代码，只证明能力与约束。

- SP-2 **通过**：macOS、Windows、Linux 的 Wails server 构建都能提供前端资源、`runtime.js` 与生成绑定；Playwright 在浏览器中调用真实 Go 方法并接收事件，结果为 `pong:browser` / `browser-event` 且无页面错误。因此端到端测试可以采用 server 构建，不必为每用例启动真实桌面窗口。Linux server 编译仍需要 GTK4 / WebKitGTK 6.0 开发包，因为 Go 编译器会编译 Wails 的 Linux 依赖。
- SP-3 **通过**：不引入 trash 或剪贴板依赖，按平台自写窄实现。macOS 使用 `NSFileManager trashItemAtURL`、`NSPasteboardTypeHTML` + `NSPasteboardTypeString`、`NSWorkspace activateFileViewerSelectingURLs`；Windows 使用 `SHFileOperationW` + `FOF_ALLOWUNDO`（不是 Spec 原写的 `IFileOperation`）、Win32 `CF_HTML` + `CF_UNICODETEXT`、`explorer /select,`；Linux 优先 `gio trash` 并按 freedesktop Trash 规范兜底，剪贴板使用 GTK4 `GdkClipboard` 同时提供 `text/html` 与 `text/plain`，文件管理器使用 D-Bus `org.freedesktop.FileManager1.ShowItems`，失败时返回 `unsupported` 而不冒充选中成功。`navigator.clipboard.write` 与 `execCommand("copy")` 在无用户激活的 WKWebView 自动化中均被拒绝，不能作为插件异步完成后的可靠实现。Linux 的 D-Bus / 文件管理器效果在 headless CI 中只能证明调用链与返回成功，视觉上的选中状态仍列入原生冒烟清单。
- SP-4 **通过**：主窗口关闭路径使用窗口关闭钩子取消并进入保存；macOS `Cmd+Q` 走应用级 `ShouldQuit`，两者必须汇入同一个 `running/flushing/closing` 状态机。保存完成后按原始入口重新触发关闭或退出。spike 使用原生 `performClose:`、`WM_CLOSE`、`gtk_window_close` 与 `terminate:` 验证，而不是只调用 Wails 的程序化 `Close()`；首次取消、保存完成、最终退出在三平台成立。
- SP-5 **原方案部分失败，决策已调整**：macOS 使用 hidden-inset 标题栏时三个系统按钮对象存在、窗口为 full-size content，前端拖拽区域为 `--wails-draggable: drag`。Windows 使用 frameless + `WebView2CompositionHosting` + `--wails-non-client-region` 时，程序化 `WM_NCHITTEST` 返回 caption / minimize / maximize / close 的原生值（2 / 8 / 9 / 20），因此 hit test、拖动、调整大小与 Snap Layout 的区域语义走原生路径；按钮本身由前端按 Windows 样式自绘，按钮激活输入由 Wails 转发回 WebView，不能误认为系统自动执行对应窗口动作，动作绑定见 `docs/specs/core/app.md` §顶栏。这些程序化检查证明对象、样式掩码与 hit testing 路径存在；macOS 红绿灯外观、Windows 自绘按钮视觉、拖动与双击最大化仍需在界面实现任务或发布前做一次人工原生冒烟，但 `WebView2CompositionHosting` 仍为实验能力，若人工冒烟暴露渲染、输入或焦点问题，Windows 回退为系统标题栏；这些检查不构成另一项架构阻塞。Linux 在 Wails v3.1.0 中没有等价的 non-client hit-test 支持，frameless 后无法保留系统按钮；因此 Linux 不自绘窗口控制区，使用系统标题栏，前端顶栏位于其下且不画窗口控制按钮。
- SP-6 **除真实系统粘贴补验外通过**：两个真实 Wails 窗口在三个平台都能经 Go `http.Handler` 资源路由加载 `/plugins/test/worker.js` 的 module Worker（spike 用响应头确认没有走静态嵌入资源），`crypto.subtle.digest` 可用且 SHA-256 输出 32 字节，跨窗口事件可收发。粘贴事件能携带 `File` 对象目前只由 DOM 级 paste 事件验证支持；尝试用合成系统键事件模拟真实粘贴不足以构成可信用户激活，不能作为通过或失败证据。IMG-1 实现任务必须用真实系统剪贴板与真实用户粘贴补验；若失败，再按本节开头说明增加原生剪贴板读取通道。

## 待确认问题

- `site/` 文档站部署托管位置（`docs/develop.md` §文档）。
