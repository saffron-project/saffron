# plugin-host Spec

模块：`frontend/src/plugin-host/` · 需求：PL-1 ~ PL-5、PB-1 ~ PB-3、UI-6、MK-7、NET-2 · 界面：`docs/design.md` §D7、§E2 · 架构：`docs/architecture.md` §故障隔离、`docs/assets/architecture/modules.html` 图 3、图 6、图 7（修改模块边界、插件机制或数据流时必读）

## 职责

为功能性与发布插件创建 Web Worker，实现 `ctx`（`docs/specs/packages/plugin-api.md` §ctx），注册与撤销插件的贡献点，监视插件故障，并在窗口之间同步插件视图。编辑器插件由 `editor-host` 加载，主题插件由 `shell` 加载。

本模块调用 `shell`、`commands`、`editor-host` 与 `bridge`，它们不反向调用本模块：面板、视图、状态项、通知、发布目标名称都注册到 `shell` 提供的注册表（`docs/specs/frontend/shell.md` §注册表），注册时附带回调（如视图操作），由 `shell` 在用户操作时调用。

## 接口

```ts
type PluginState = 'disabled' | 'starting' | 'active' | 'failed';

export function start(): Promise<void>;                     // 由 frontend/src/main.ts 调用
export function state(pluginId: string): PluginState;
```

## 行为

### RPC 超时与取消

按调用类别设置超时：

| 类别 | 超时 |
| --- | --- |
| `activate` | 10 秒 |
| `deactivate` | 2 秒 |
| `net.fetch` | 插件请求 `timeoutMs` 加 5 秒传输余量，最高 125 秒 |
| 用户交互（`showDialog`、`pickFiles`、`addAccount`） | 不设宿主固定超时，由用户关闭、窗口关闭或 Worker 终止结束 |
| 发布目标反向 `publish` 与命令执行 | 不设宿主固定超时；Worker 仍须响应看门狗，重复触发由 §发布 的串行化规则控制 |
| 其他普通 `req` | 30 秒 |

每次 RPC 有 request id。Worker 被终止、宿主关闭插件或调用方取消时，宿主只停止等待并立即拒绝对应 Promise；已经进到 Go 或远端系统的操作**不保证取消**，`net.fetch` 的 Go 请求可能继续到自身超时，`publish` 的远端副作用也不能撤销。写发布记录失败时仍按目标插件的补偿机制处理。RPC 超时后同一 request id 迟到的响应必须丢弃；调用方只收到一次结果。

### 加载（图 3）

1. `plugin.list()` 取得已启用插件；按清单先注册贡献点：命令（未激活时执行会等待激活完成）、侧边栏图标与面板、状态项、设置项、发布目标声明。
2. 编辑器加载完成、文章可输入之后（不阻塞 NF-2），为每个 `feature` / `publish` 插件 `new Worker('/plugins/<id>/<main>?v=<插件版本>', { type: 'module', name: id })`。没有打开文章时在外壳首轮渲染后立即开始（不等 `markReady`），保证插件面板、插件命令与发布目标在无文章时可用（PL-2、CMD-3）。
3. Worker 运行时发送 `ready`，宿主以普通 `req` 调用其 `activate` 方法（携带清单与设置快照）；`res` 成功后状态为 `active`。超过 10 秒未完成视为失败。
4. 收到 `plugin:changed` 时重新读取 `plugin.list()` 并比较启用状态、版本与清单内容；新启用或版本变化的插件按「撤销旧贡献点 → 终止旧 Worker → 注册新贡献点 → 启动新 Worker」重载，停用的插件按 §停用 处理。
5. 模块 Worker、`crypto` 与跨窗口事件的三平台可行性已由 SP-6 验证；真实系统粘贴产生 `File` 对象仍按 `docs/architecture.md` §架构验证 的残留项，在图片粘贴实现任务中补验。

### RPC 协议

Worker 与宿主之间以 `postMessage` 传递结构化克隆消息：

| 消息 | 方向 | 字段 |
| --- | --- | --- |
| `ready` | 插件 → 宿主 | — |
| `req` | 双向 | `id`、`method`、`args`；宿主用 `activate` / `deactivate` 两个方法控制生命周期 |
| `res` | 双向 | `id`、`ok`、`value` 或 `error: { message, stack?, code?, detail?, params? }` |
| `evt` | 双向 | `name`、`data`（设置变更、视图操作、当前文章变化、发布进度、命令可用状态、回调释放等） |
| `ping` / `pong` | 宿主 ↔ 插件 | `n` |
| `error` | 插件 → 宿主 | 未捕获的异常与未处理的 Promise 拒绝 |

- 函数与回调：结构化克隆不能传函数。运行时在序列化参数时把函数替换为 `{ $cb: <回调 id> }`；对端调用该引用时向持有方发送 `req`（`method` 为 `cb.<回调 id>`），结果经 `res` 返回。`Disposable.dispose()` 使运行时发送 `evt`（`name: 'cb.dispose'`，`data` 为回调或注册 id）；对端收到后释放引用，已经开始的调用可完成，新调用以错误拒绝。Worker 终止时其全部回调与注册视为隐式释放。
- 实现对象（`PublishTargetImpl`、拖放处理者）同样按回调引用注册：宿主调用目标插件的 `publish` 是宿主 → 插件 Worker 的反向 `req`。
- `Uint8Array` 不是 Transferable：发送方转移其底层 `ArrayBuffer`（随消息附带 `byteOffset` / `byteLength`），接收方据此重建视图。转移后发送方原视图失效（长度归 0），插件需要继续使用时必须先复制。
- 错误接收方按 `{code, message, detail, params}` 重建 `SaffronError`；没有 `code` 时按 `internal` 处理（`docs/specs/packages/plugin-api.md` §共享错误）。
- 每个 `req` 按 §RPC 超时与取消 的类别表超时；超时以 `timeout` 错误拒绝。Worker 被 `terminate` 时，它的全部未完成 `req` 立即以错误拒绝，它注册的回调与贡献点全部撤销。

### ctx 到核心的映射

| ctx 方法 | 实现 |
| --- | --- |
| `storage.*` | `bridge` 的 `plugin.storageGet/storageAll/storageSet/storageDelete`，宿主填入调用方的 `pluginId` |
| `secrets.*` | `platform.secretGet/secretSet/secretDelete`，同上按 `pluginId` 隔离 |
| `settings.get` | 激活时下发、随 `settings:changed` 更新的快照（已按清单补默认值）。设置页（E3）写入插件设置前按清单声明校验类型、`enum` 取值与 `number` 范围，不合法拒绝写入 |
| `workspace.resolve` | `@saffron/plugin-api` Worker 运行时本地实现，不经 RPC |
| 其他 `workspace.*` | `workspace.pickFiles` 映射到 `bridge.platform.pickFiles` 并保留 `skipped`；`readFile` / `writeAsset` 等映射到对应 bridge 方法；`current`、内容与元数据事件映射到 `editor-host` 接口与 `document:meta-changed` |
| `publishHistory.*`、`clipboard`、`shell.openExternal` | 对应的 `bridge` 方法 |
| `net.fetch` | 见 §网络转换 |
| `ui.*`、`publish.*`、`commands.register`、`editor.*` | 本模块的注册表与 `shell` 注册表 |

`ctx` 调用 Go 服务时由宿主填入 `pluginId`，插件不能冒用其他插件的身份（`secrets`、`storage`、`settings` 都按 `pluginId` 隔离）。宿主订阅 `document:meta-changed`，把 `path` 转发给所有已注册 `onDidChangeMeta` 的 Worker；插件停用或 Worker 终止时退订。`bridge` 中不存在的值（`null`）进入 Worker 前按插件 API 转为 `undefined`。

### 网络转换

`ctx.net.fetch`（`docs/specs/packages/plugin-api.md` §ctx）到 `netproxy.Fetch`（`docs/specs/core/netproxy.md` §接口）的逐字段换算：

| 插件 API | netproxy |
| --- | --- |
| `body` 为 string | `BodyText` |
| `body` 为 `Uint8Array` | `BodyBase64`（base64 编码） |
| `body.multipart[].data` 为 string / `Uint8Array` | `Part.Text` / `Part.Base64`（只填一个） |
| `responseType` 缺省或 `'text'` | `ResponseType: "text"`，原样返回 |
| `responseType: 'bytes'` | `ResponseType: "base64"`，宿主解码为 `Uint8Array` 返回 |
| `responseType: 'json'` | `ResponseType: "text"`，宿主 `JSON.parse`；解析失败以 `invalid` 错误拒绝 |
| `timeoutMs` | `TimeoutMs`（超过 120000 按 120000） |
| `proxy` | `Proxy`（原样传递，代理解析与优先级见 `docs/specs/core/netproxy.md`） |

### 故障隔离（PL-4）

- 看门狗每 1 秒发送 `ping`，连续 5 个有效 tick 未收到 `pong` 时 `terminate()` Worker，状态为 `failed`，通知 D7「插件无响应」。两次看门狗 tick 间隔超过 2 秒时，视为宿主 WebView 被挂起、定时器被节流或主线程被阻塞：同一段连续不活跃只在首个延迟 tick 清零一次未回应计数并发送新的 `ping`，恢复正常间隔后的再次不活跃才重新宽限；持续节流中的后续延迟 tick 仍计入未回应 probe，保证真正卡死的 Worker 最终会被终止。间隔小于 750 毫秒的补发 tick 不作为新的响应机会，避免系统补偿触发在短时间内耗尽计数。插件的长任务须分片让出事件循环（`docs/specs/packages/plugin-api.md` §ctx），否则会被误判。
- `error` 消息与 RPC 中插件方抛出的异常：通知 D7（同一插件相同摘要的通知 10 秒内只显示一次），插件保持 `active`；`activate` 失败或看门狗判定卡死：通知 D7 并置为 `failed`。通知文字为结构化信息（插件 id、错误摘要），由 `shell` 用 `i18n` 组装。
- `failed` 的插件：撤销其界面与命令（同停用），在插件管理中重新开关即可重新加载。
- D7「停用插件」调用 `plugin.setEnabled(id, false)`。

### 停用（PL-3）

- 调用插件的 `deactivate`（最多等 2 秒），然后 `terminate()`；撤销该插件注册的命令、快捷键、侧边栏图标、面板、状态项、设置页条目、发布目标与拖放处理者，关闭它的外置窗口与对话框。界面在同一帧内消失。

### 视图

- `ctx.ui.setView(viewId, tree)` 写入 `shell` 的视图注册表，渲染端（插件区面板、外置窗口、设置页、对话框）由 `ui-kit` 渲染（`docs/specs/frontend/ui-kit.md` §视图渲染）。
- 面板控制：`openWindow` / `closeWindow` 调用 `app.openPluginWindow` / `app.closePluginWindow`，并经 `shell` 注册表提供的面板位置回调调整面板位置；`openSettings` 调用 `shell` 打开设置页；`notify` 写入 `shell` 的通知注册表。
- 状态项：`setStatus` 写入 `shell` 的状态项注册表后返回内部句柄，再次调用只更新文本不改动顺序；点击执行 `command` 指定的命令（须为该插件已注册的命令，否则忽略）。
- 外置窗口（UI-6）：视图树与用户操作以前端事件同步，事件名以 `view:` 开头（这是前端跨窗口事件，不是 Go 模块事件）：

`UiEventMap` 的类型由 `bridge` 定义（`docs/specs/frontend/bridge.md` §类型归属与对应），事件行为如下：

| 前端事件 | 载荷种类 | 方向 |
| --- | --- | --- |
| `view:updated` | `{pluginId, viewId, tree}` | 主窗口 → 外置窗口 |
| `view:request` | `{pluginId, viewId}` | 外置窗口 → 主窗口（窗口加载完成后请求当前视图树） |
| `view:action` | `{pluginId, viewId, action: ViewAction, windowId}` | 外置窗口 → 主窗口；外层 `windowId` 只是传输路由，`action.windowId` 是唯一权威来源，不一致时丢弃该操作并记日志 |
| `view:dialog` | `kind: 'spec' / 'busy' / 'result'` | 双向：按插件显式传入 `showDialog` 的 `windowId` 路由；`'main'` 表示主窗口 |

- `kind: 'spec'` 由宿主发往渲染窗口。宿主保留 `DialogSpec.onBusyClick`，发送前移除该函数字段，保证载荷可序列化。
- 渲染窗口中点击 `busyButton` 时发送 `kind: 'busy'`，宿主调用保留的 `onBusyClick(values)`；对话框保持打开。
- `kind: 'result'` 双向使用：用户在渲染窗口关闭对话框时发往宿主，宿主据此解决 `showDialog`；插件调用 `closeDialog` 时由宿主发往渲染窗口，要求其关闭。
- 收到 `app:plugin-window-closed` 时通知插件 `onDidCloseWindow`。宿主自己调用 `closePluginWindow`（包括停用插件时）会先把该窗口记入程序化关闭集合；事件命中该集合时只清理状态，不在插件区重开面板。未命中（用户在系统窗口按钮关闭，或外置窗口中的 `[回到插件区]`）才在插件区重新打开该面板（`docs/design.md` §C3）。

### 发布（PB-1 ~ PB-3）

`ctx.publish.run(targetId, req, onProgress)` 在宿主侧按顺序执行：

1. 目标不存在或所属插件未激活：以错误拒绝，原因用 `i18n` 生成。
2. 宿主按 `(targetId, accountId, path)` 串行化发布：同一键已有在途发布时，后来的 `run` 等待前者完成，再重新读取文章与发布记录；不同键可以并行。
3. `editorHost.flush(req.path)` 确保该文章无未保存内容（无论它是不是当前文章）；保存失败或文章处于冲突时**中止发布**，错误保留 `code` / `params` 返回（`docs/specs/frontend/editor-host.md` §flush）。
4. `document.read(path)` 得到磁盘上的 `Doc`，宿主构造插件 API 的 `Article`：`path` 与 `body` 来自 `Doc`，`meta` 来自 `Doc.meta`，`title` 在 `meta.title` 为非空字符串时使用该值，否则用文件名去掉 `.md`。
5. `needsAccount` 的目标：反向调用目标插件的 `listAccounts`，按 `req.accountId` 找到完整 `Account`；找不到时以错误拒绝，原因用 `i18n` 生成。`needsAccount: false` 的目标跳过账号检查并以 `account: null` 调用。
6. 反向调用目标插件的 `publish(publishReq, progress)`；`progress` 经 `evt` 转发给调用方 Worker 的 `onProgress` 回调（以本次 `run` 的调用 id 关联）。
7. 结果或错误返回给调用方。宿主产生的错误在进入 Worker 前用 `i18n.errorText(code, params)` 生成中文 `message`，原始英文 `message` / 系统错误保留在 `detail`；目标插件自己抛出的错误原样返回，目标插件负责其中文界面文案。

`listAccounts` / `addAccount` / `list` / `onDidChangeTargets` 都查询本模块维护的发布目标注册表；插件启停时增删目标并通知订阅者。`addAccount` 把调用方传入的 `windowId` 原样传给目标插件的实现。目标插件的账号集合发生变化时，目标插件可调用 `ctx.publish.notifyAccountsChanged`（见 `@saffron/plugin-api`）；宿主把它作为目标变更事件转发，便捷发布据此重新读取账号。

### 拖放

- 启动时调用 `editorHost.setDropHandler`：先按 `docs/specs/packages/plugin-api.md` §拖放 的规则做 MIME 与大小预检，再按注册顺序询问各插件的拖放处理者，第一个返回 Markdown 的生效；都不处理时返回 `undefined`。

## 测试插件

`testdata/plugins/` 中每项能力一个（PL-2）；`api` 方式发布能力的验收插件是 `cap-publish-api`。WordPress 的真实平台验收由 `saffron-project/saffron-plugin-wordpress` 仓库负责。

| 目录 | 验证 |
| --- | --- |
| `cap-command` | 命令注册、快捷键、命令面板中显示来源 |
| `cap-panel` | 面板视图、侧边栏图标、视图操作回传 |
| `cap-window` | 外置窗口打开、同步、关闭后回到插件区 |
| `cap-status` | 底栏状态项及点击执行命令；隐藏底栏后插件功能不受影响（UI-5） |
| `cap-dialog` | 对话框按钮、表单值、`busyButton` 与 `onBusyClick` |
| `cap-settings` | 声明式设置项与设置页视图、变更通知、非法值被拒绝 |
| `cap-storage` | `storage` 与 `secrets` 的隔离 |
| `cap-publish-api` | API 方式的发布目标：账号列表、添加账号、发布进度与写发布记录（PB-1） |
| `cap-publish-copy` | 复制方式的发布目标：剪贴板内容与打开编辑页（PB-1） |
| `cap-crash` | 抛出异常、`activate` 失败 |
| `cap-hang` | 死循环：看门狗终止并通知，写作与自动保存不受影响（PL-4） |
| `cap-theme` | 主题变量覆盖主窗口与插件界面（PL-5） |
| `cap-editor` | 第二个编辑器插件，验证切换机制（ED-7） |

## 测试

- 以上测试插件的端到端用例。
- 停用插件后其全部界面消失（PL-3）。
- 插件 A 无法通过 `ctx` 读取插件 B 的 `storage` / `secrets`。
- 回调引用：双向调用、释放后调用被拒绝、Worker 终止时未完成的调用以错误返回；带 `code` / `detail` 的错误重建为 `SaffronError`。
- 发布前文章已保存（含非当前的背景文章），发布内容与磁盘一致；保存失败或冲突时发布中止。
- `net.fetch` 的 `json` / `bytes` / multipart / proxy 转换与 `netproxy` 的契约一致。
- 外置窗口对话框：`view:dialog` 载荷不含函数且可序列化；`busyButton` 的 `kind: 'busy'` 能调回插件的 `onBusyClick`；用户关闭与 `closeDialog` 的 `kind: 'result'` 方向正确。
