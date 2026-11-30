# 架构文档

本文描述 Saffron 的架构：模块边界、插件机制、数据与数据流、文件布局。需求只以 `docs/prd.md` 中的编号引用（如 SV-1），界面与交互见 `docs/design.md`，所用框架与依赖见 `docs/develop.md` §技术选型，测试流程见 `docs/develop.md` §测试。

## 总体结构

```text
┌───────────────── 主窗口 WebView ─────────────────┐   ┌ 外置插件窗口 ─────┐
│ shell：侧边栏 / 文章列表 / 写作区 / 插件区 / 底栏  │   │ 渲染同一份视图模型 │
│ commands：命令、快捷键、命令面板、快速打开         │   └────────┬─────────┘
│ editor-host ── 编辑器插件（主线程）                │            │
│ plugin-host ── 每个插件一个 Web Worker + 看门狗    │            │
│ ui-kit：组件 + 声明式视图渲染器                    │            │
│ bridge：封装 Wails 绑定与事件                      │            │
└──────────────┬───────────────────────────────────┘            │
               │ 绑定调用（请求 / 响应）+ 事件（推送）            │
┌──────────────┴──────────────── Go 核心 ────────────────────────┴┐
│ app / workspace / document / history / settings / appstate      │
│ plugin / netproxy / platform / store                             │
└──────────────────────────────────────────────────────────────────┘
```

| 运行位置 | 内容 | 原因 |
| --- | --- | --- |
| Go 进程 | 文件读写、文件监听、SQLite、钥匙串、网络请求、系统集成、窗口管理 | 文件只能有一个写入者（见 §关键流程）；插件的网络请求绕开 WebView 的 CORS |
| 主窗口主线程 | 界面外壳、命令、编辑器插件、声明式视图渲染 | 编辑器要满足 NF-3，必须直接操作 DOM |
| Web Worker（每个插件一个） | 功能性插件、发布插件的代码 | WKWebView / WebKitGTK 中 iframe 与主页面共用主线程，只有 Worker 能隔离卡死（PL-4） |
| 外置窗口 | 插件视图的另一个渲染端（UI-6） | 插件代码仍在主窗口的 Worker 中运行，外置窗口只渲染与回传操作 |

## Go 核心模块

| 模块 | 职责 | 相关需求 |
| --- | --- | --- |
| `app` | 装配各服务、创建主窗口与外置窗口、生命周期（退出前保存）、事件转发 | UI-6、SV-1 |
| `workspace` | 打开文章库、目录树、新建 / 重命名 / 删除（移到回收站）/ 在文件管理器中显示、递归监听文件变化、快速打开所需的标题索引（内存） | WS-1 ~ WS-5 |
| `document` | 读取文章并拆分 front matter 与正文；按修改操作合成并原子写入；记录自身写入的哈希以识别外部修改；冲突时暂停该文章的保存 | ED-3、ED-4、SV-1、WS-5 |
| `history` | 读取与追加发布记录，写入经 `document` 完成 | PH-1 ~ PH-3 |
| `settings` | 核心与各插件设置的读写，修改后推送事件 | UI-7 |
| `appstate` | 上次的文章库 / 文章 / 光标、布局尺寸与开关状态 | WS-1、UI-1 |
| `plugin` | 扫描内置与已安装插件、解析清单、启用 / 停用 / 卸载 / 从文件夹安装、通过资源处理器提供插件文件（`/plugins/<id>/…`） | PL-1 ~ PL-3 |
| `netproxy` | 代插件发出 HTTP 请求，统一超时与错误信息 | PB-1、WP-1 ~ WP-5 |
| `platform` | 钥匙串、回收站、在文件管理器中显示、HTML 剪贴板、在系统浏览器打开链接、文件选择框；按平台分文件实现 | WS-3、WP-1、CP-1、PH-2 |
| `store` | 打开 SQLite、执行内嵌迁移 | — |

依赖方向：`app` 依赖其余模块；`history` 依赖 `document`；`document`、`workspace` 依赖 `platform`；`settings`、`appstate`、`plugin` 依赖 `store`；其余模块之间不互相依赖。

## 前端模块

| 模块 | 职责 | 相关需求 |
| --- | --- | --- |
| `bridge` | 封装 Wails 生成的绑定与事件，其他模块只经它与 Go 通信；测试时替换为内存实现 | — |
| `shell` | 布局、侧边栏、文章列表、插件区与面板、底栏、专注模式、设置页、通知 | UI-1 ~ UI-5、UI-7、PL-4 |
| `commands` | 命令注册表、快捷键（`Mod` 按平台映射）、命令面板、快速打开、最近使用 | CMD-1 ~ CMD-3、WS-4、NF-1 |
| `editor-host` | 编辑器插件契约、切换编辑器、自动保存调度 | ED-7、SV-1、SV-2 |
| `plugin-host` | 为插件创建 Worker、RPC、注册清单中的贡献点、看门狗、停用时撤下插件的全部界面 | PL-2 ~ PL-4 |
| `ui-kit` | 核心界面与声明式视图共用的组件；主题变量的消费方 | PL-5 |
| `i18n` | 界面文案集中管理，MVP 只有中文 | NF-6 |

主窗口与外置窗口使用同一份前端构建，按地址参数区分渲染内容。

## 插件机制

### 清单

每个插件一个目录，根部是 `saffron-plugin.json`：

```json
{
  "id": "saffron.wordpress",
  "name": "WordPress",
  "version": "0.1.0",
  "type": "publish",
  "main": "dist/main.js",
  "contributes": {
    "commands": [{ "id": "wordpress.addAccount", "title": "添加 WordPress 账号" }],
    "settings": [],
    "panels": [],
    "statusItems": [],
    "sidebarIcons": [],
    "publishTargets": [{ "id": "wordpress", "name": "WordPress", "mode": "api", "needsAccount": true }]
  }
}
```

`type` 取 `editor` / `publish` / `feature` / `theme`。贡献点在插件代码运行前即可由核心展示（命令面板、侧边栏图标、设置项），插件激活时再绑定实现。

内置插件与第三方插件使用同一套清单和 API；区别只在来源（内置插件打包进程序，见 §文件布局）和 PL-3 中的停用 / 卸载限制。

### 按类型的运行方式

| 类型 | 运行位置 | 入口 |
| --- | --- | --- |
| 功能性、发布 | 独立的 Web Worker | `main` 导出 `activate(ctx)` |
| 编辑器 | 主线程 ES 模块 | `main` 导出 `mount(container, editorApi)`，返回实例（取内容、设内容、聚焦、销毁、撤销历史） |
| 主题 | 不运行代码 | 清单中声明 CSS 变量文件与字体文件，字体规格见 `docs/design.md` §字体 |

编辑器插件运行在主线程，第三方编辑器插件卡死时无法按 PL-4 隔离；MVP 只有内置编辑器（ED-7），此限制可接受，以后需要时再评估。

### 插件 API（`ctx`）

| 命名空间 | 能力 |
| --- | --- |
| `commands` | 注册、执行命令 |
| `settings` | 读写本插件设置，监听变更 |
| `storage` | 本插件的键值存储（如便捷发布的卡片列表） |
| `secrets` | 读写系统钥匙串中本插件的条目 |
| `workspace` | 当前文章路径与内容、监听切换；读取文章库内文件；在文章旁写入资源文件（图片插件） |
| `publishHistory` | 按文章路径列出、追加发布记录；不提供修改与删除（PH-3） |
| `publish` | 发布插件注册发布目标；便捷发布插件列出全部目标并调用其发布 |
| `net` | `fetch`，经 Go `netproxy` 发出 |
| `clipboard` | 写入纯文本与 HTML |
| `shell` | 在系统浏览器中打开链接 |
| `ui` | 面板、底栏状态项、侧边栏图标、对话框、通知、独立窗口的视图 |
| `editor` | 在光标处插入 Markdown、拦截粘贴与拖入（图片插件） |

所有调用都是异步 RPC；API 类型与 Worker 端运行时放在 `packages/plugin-api/`。

### 声明式视图

插件界面（面板、卡片、表单、对话框、状态项、插件设置页）不由插件直接写 DOM：插件在 Worker 中提交一棵 JSON 视图树，核心用 `ui-kit` 渲染，用户操作以 `{节点 id, 动作, 值}` 回传给插件。

- 视觉与主题自动符合 `docs/design.md` §设计风格，主题切换覆盖插件界面（PL-5）。
- 同一份视图树可以渲染在插件区或外置窗口（UI-6），由 Go 在窗口之间转发。
- 节点种类按 MVP 内置插件的需要提供：文本、图标、按钮、链接、分段选择、输入框、密码框、下拉选择、开关、卡片、可拖动排序的列表、行 / 列布局、状态行。新增节点种类需更新 `ui-kit` 的 Spec。
- 插件设置项分两类：简单设置项在清单 `contributes.settings` 中声明，由核心生成表单；账号列表这类复杂设置由插件提交视图树（如 WordPress 的 E3）。

### 发布目标

- 发布插件在 `activate` 中为清单里声明的每个 `publishTargets` 注册实现：列出账号、添加账号（弹出插件对话框）、发布选项（如 WP-4 的草稿 / 公开）、发布（返回进度、结果或失败原因）。
- 便捷发布插件只通过 `ctx.publish` 列出与调用发布目标，不依赖具体平台，新装的平台插件无需改动即可加入（PB-2）。
- 发布的输入是一篇文章的路径与当时的内容；发布记录按该路径写入，与之后切换到哪篇文章无关（PH-1）。

### 故障隔离

- 插件 RPC 抛出的错误与 Worker 的未捕获异常都归到该插件，触发通知（D7）。
- 看门狗每秒向每个 Worker 发心跳，约 5 秒无回应即终止 Worker、标记插件出错并通知；写作区与自动保存不受影响（PL-4）。
- 停用插件时终止其 Worker，并撤下它注册的命令、面板、状态项、图标与发布目标（PL-3）。

## 数据

### 文章文件

- `document` 是文章文件唯一的写入者。读取时把文件拆成 front matter（YAML 节点树）和正文；保存时按「修改操作」合成：正文整体替换，front matter 只修改被改动的字段，未修改的 front matter 保留原文字节，不认识的字段原样保留（ED-4）。
- 编辑器插件通过 `editorApi` 读写标题等元数据，实际修改由 `document` 执行；发布记录由 `history` 以追加操作写入同一份 front matter。
- 发布记录在 front matter 中的格式（字段名在 `history` 的 Spec 中定稿）：

  ```yaml
  saffron:
    publish:
      - platform: wordpress
        account: https://baba.blog baba
        at: 2026-11-27T14:02:00+08:00
        url: https://baba.blog/?p=123
        id: "123"
  ```

- 原子写入：先写同目录下的临时文件（`.<文件名>.saffron-tmp`），fsync 后 rename 覆盖原文件（SV-1）。临时文件只在写入期间短暂存在；进程在写入中被杀时可能残留，打开文章库时 `workspace` 删除残留的同名模式文件，文章列表不显示它们。这是 NF-5 的唯一例外：同目录才能保证 rename 原子。

### SQLite

数据库位于用户配置目录（`os.UserConfigDir()/Saffron/saffron.db`），WAL 模式，单连接；迁移为内嵌的 `internal/store/migrations/NNNN_<name>.sql`，按 `PRAGMA user_version` 在事务中依次执行。

| 表 | 内容 |
| --- | --- |
| `settings(scope, key, value_json)` | 设置；`scope` 为 `core` 或插件 id |
| `app_state(key, value_json)` | 上次的文章库、文章与光标，布局尺寸与开关状态 |
| `plugins(id, version, source, enabled, installed_at)` | 已安装插件与启用状态；`source` 为 `builtin` 或 `user` |
| `plugin_storage(plugin_id, key, value_json)` | 插件键值存储 |

SQLite 不保存文章内容与发布记录。快速打开（WS-4）的标题索引只在内存中，NF-2 实测不达标时再考虑持久化。

### 钥匙串

插件的凭据（如 WP-1 的应用密码）经 `ctx.secrets` 存入系统钥匙串，条目名为 `Saffron/<插件 id>/<键>`，不写入 SQLite 与任何文件。

### 用户配置目录

```text
<UserConfigDir>/Saffron/
├── saffron.db
├── plugins/<id>/        # 从文件夹安装的插件（PL-3）
└── logs/
```

## 关键流程

### 打开与保存

1. 打开文章：`document.Open(path)` 返回正文、元数据与内容哈希。
2. 编辑器内容变脏后，`editor-host` 按 SV-1 的节奏调用 `document.Save(path, 修改操作, baseHash)`；切换文章、窗口失焦、退出时立即调用。未修改的文章不发起保存（ED-3）。
3. `document` 对该路径加锁，校验磁盘内容仍是 `baseHash`，合成并原子写入，返回新哈希；失败返回原因，前端在底栏显示并重试（SV-2）。

### 外部修改

1. `workspace` 收到文件变化，`document` 计算哈希，与自己最后写入的哈希相同则忽略。
2. 文章未打开：只更新文章列表与标题索引。文章已打开且无未保存改动：推送重新加载。有未保存改动：推送冲突（D6），该文章的保存暂停到用户选择为止（WS-5）。

### 添加发布记录

1. 发布插件调用 `ctx.publishHistory.add(path, record)`，`history` 经 `document` 对该路径加锁后追加并写入。
2. 若该文章正在编辑器中打开，推送元数据变更，编辑器更新 front matter 状态，不影响正文与撤销历史；有未保存的正文时，下一次保存在新的 front matter 上合成。

### 外置窗口

1. 插件调用 `ctx.ui.openWindow(view)`，Go 创建外置窗口，加载前端并标明要渲染的插件视图。
2. 视图树更新与用户操作都经 Go 事件在主窗口与外置窗口之间转发。
3. 主窗口关闭即退出应用，外置窗口随之关闭（UI-6）。

### 退出

关闭主窗口时 Go 先拦截关闭，推送「立即保存」事件；前端保存完所有脏文章后通知 Go 继续退出。超时（数秒）仍未完成则直接退出，已写入的内容由原子写入保证完整。

## 前后端通信

- 请求 / 响应：Go 服务的公开方法由 Wails 生成 TS 绑定，前端只在 `bridge` 中引用。
- 推送：Wails 事件，事件名为 `<模块>:<事件>`，如 `document:external-change`、`document:meta-changed`、`settings:changed`、`plugin:view-updated`。
- 插件与核心：插件 Worker 与 `plugin-host` 之间用 `postMessage` RPC；`plugin-host` 再按需调用 `bridge`。

## 文件布局

```text
saffron/
├── main.go  go.mod  Taskfile.yml  package.json  pnpm-workspace.yaml
├── build/                    # Wails 打包配置与图标
├── internal/
│   ├── app/  workspace/  document/  history/  settings/  appstate/
│   ├── plugin/  netproxy/
│   ├── platform/             # *_darwin.go / *_windows.go / *_linux.go
│   └── store/                # 含 migrations/
├── frontend/                 # 主窗口与外置窗口
│   ├── bindings/             # wails3 生成，不提交
│   └── src/  bridge/  shell/  commands/  editor-host/  plugin-host/  ui-kit/  i18n/  styles/
├── packages/
│   ├── plugin-api/           # @saffron/plugin-api：API 类型与 Worker 端运行时
│   └── markdown/             # 共用的 Markdown 解析、序列化、转 HTML、字数统计规则
├── plugins/                  # 内置插件，构建产物经 go:embed 打包
│   ├── editor-default/  theme-light/  theme-dark/  image/  word-count/
│   └── quick-publish/  wordpress/  copy-rich-text/
├── testdata/
│   ├── plugins/              # 每项插件能力一个测试插件（PL-2）
│   └── markdown/             # Markdown 往返语料（ED-3）
└── e2e/                      # Playwright
```

- Go 包内的单元测试数据放在各包自己的 `testdata/`；根目录 `testdata/` 只放 Go 与 TS 共用的数据。
- `plugins/*/dist/` 等构建产物不提交；Go 构建前需先构建内置插件（由 Taskfile 编排）。
- 各目录创建时同步加入 `AGENTS.md` §文件索引（`docs/emphasis.md` §事项列表 第 1、2 条），模块 Spec 放在 `docs/specs/`。

## 待验证

以下问题先做 spike（做法见 `docs/develop.md` §Spike 任务），结论写回本节，再写对应模块的 Spec。

| 编号 | 问题 | 通过标准 |
| --- | --- | --- |
| SP-1 | 编辑器内核：ProseMirror（配 remark）与 CodeMirror 6 实时预览二选一 | 以 `testdata/markdown/` 的语料验证 ED-3（未修改的块保留原文）；10 万字文档在 WebKit 中满足 NF-3；ED-1、ED-2 的实现成本可接受 |
| SP-2 | Wails server 构建能否承载端到端测试 | 绑定调用与事件在浏览器中可用，Playwright 可驱动真实 Go 后端 |
| SP-3 | 原生能力：回收站、HTML 剪贴板、在文件管理器中选中文件 | 三个平台各有可用实现，确定是自写还是引入依赖 |
| SP-4 | 退出前保存：Wails v3 能否拦截主窗口关闭并等待前端保存完成 | 三个平台关闭主窗口与 `Mod+Q` 都不丢最后的输入 |

## 待确认问题

无。
