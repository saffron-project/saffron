# plugin-host Spec

模块：`frontend/src/plugin-host/` · 需求：PL-1 ~ PL-5、PB-1 ~ PB-3、UI-6 · 界面：`docs/design.md` §D7、§E2 · 架构：`docs/architecture.md` §故障隔离、`docs/assets/architecture/modules.html` 图 3、图 6、图 7

## 职责

为功能性与发布插件创建 Web Worker，实现 `ctx`（`docs/specs/packages/plugin-api.md` §ctx），注册与撤销插件的贡献点，监视插件故障，并在窗口之间同步插件视图。编辑器插件由 `editor-host` 加载，主题插件由 `shell` 加载。

本模块调用 `shell`、`commands`、`editor-host` 与 `bridge`，它们不反向调用本模块：面板、视图、状态项、通知、发布目标名称都注册到 `shell` 提供的注册表（`docs/specs/frontend/shell.md` §注册表），注册时附带回调（如视图操作），由 `shell` 在用户操作时调用。

## 接口

```ts
type PluginState = 'disabled' | 'starting' | 'active' | 'failed';

export function start(): Promise<void>;                     // 由 frontend/src/main.ts 在文章可输入后调用
export function state(pluginId: string): PluginState;
```

## 行为

### 加载（图 3）

1. `plugin.list()` 取得已启用插件；按清单先注册贡献点：命令（未激活时执行会等待激活完成）、侧边栏图标与面板、状态项、设置项、发布目标声明。
2. 编辑器加载完成、文章可输入之后（不阻塞 NF-2），为每个 `feature` / `publish` 插件 `new Worker('/plugins/<id>/<main>', { type: 'module', name: id })`。
3. Worker 运行时发送 `ready`，宿主回复 `activate`（携带清单与设置快照）；`activate` 完成后状态为 `active`。超过 10 秒未完成视为失败。
4. 收到 `plugin:changed` 时对比启用列表，增量加载或停用。

### RPC 协议

Worker 与宿主之间以 `postMessage` 传递：

| 消息 | 方向 | 字段 |
| --- | --- | --- |
| `req` | 双向 | `id`、`method`（如 `storage.get`、`command.run`）、`args` |
| `res` | 双向 | `id`、`ok`、`value` 或 `error: { message, stack? }` |
| `evt` | 宿主 → 插件 | `name`、`data`（设置变更、视图操作、当前文章变化等） |
| `ping` / `pong` | 宿主 ↔ 插件 | `n` |
| `error` | 插件 → 宿主 | 未捕获的异常与未处理的 Promise 拒绝 |

`Uint8Array` 以可转移对象传递。`ctx` 调用 Go 服务时由宿主填入 `pluginId`，插件不能冒用其他插件的身份（`secrets`、`storage`、`settings` 都按 `pluginId` 隔离）。

### 故障隔离（PL-4）

- 看门狗每 1 秒发送 `ping`，连续 5 秒未收到 `pong` 时 `terminate()` Worker，状态为 `failed`，通知 D7「插件无响应」。
- `error` 消息、RPC 中插件方抛出的异常、`activate` 失败：通知 D7（同一插件相同摘要的通知 10 秒内只显示一次）；后两种情况下插件保持 `active`，只有卡死与 `activate` 失败才置为 `failed`。
- `failed` 的插件：撤销其界面与命令（同停用），在插件管理中重新开关即可重新加载。
- D7「停用插件」调用 `plugin.setEnabled(id, false)`。

### 停用（PL-3）

- 调用插件的 `deactivate`（最多等 2 秒），然后 `terminate()`；撤销该插件注册的命令、快捷键、侧边栏图标、面板、状态项、设置页条目、发布目标与拖放处理者，关闭它的外置窗口与对话框。界面在同一帧内消失。

### 视图

- `ctx.ui.setView(viewId, tree)` 写入 `shell` 的视图注册表，渲染端（插件区面板、外置窗口、设置页、对话框）由 `ui-kit` 渲染（`docs/specs/frontend/ui-kit.md` §视图渲染）。
- 外置窗口（UI-6）：`ctx.ui.openWindow(panelId)` 调用 `app.openPluginWindow` 并在插件区关闭该面板；视图树以前端事件同步，用户操作回传：

| 前端事件（`UiEventMap`） | 载荷 | 方向 |
| --- | --- | --- |
| `view:updated` | `{pluginId, viewId, tree}` | 主窗口 → 外置窗口 |
| `view:request` | `{pluginId, viewId}` | 外置窗口 → 主窗口（窗口加载完成后请求当前视图树） |
| `view:action` | `{pluginId, viewId, action: ViewAction}` | 外置窗口 → 主窗口 |
| `view:dialog` | `{pluginId, dialogId, spec}` / `{dialogId, result}` | 双向：由外置窗口中的操作打开的对话框显示在该外置窗口 |

- 收到 `app:plugin-window-closed` 时通知插件 `onDidCloseWindow`，并在插件区重新打开该面板（`docs/design.md` §C3）。

### 发布（PB-1 ~ PB-3）

- `ctx.publish.run(targetId, req)`：
  1. 若 `req.path` 是当前文章，先 `editorHost.flush()`；
  2. `document.read(path)` 得到 `Article`；
  3. 通过 RPC 调用目标所属插件的 `publish(req, progress)`，`progress` 转发给调用方；
  4. 返回结果或错误。不同目标的发布互不等待。
- 目标所属插件停用或失败时，`run` 立即以错误返回，错误信息为「插件「名称」不可用」。

### 拖放

- 启动时调用 `editorHost.setDropHandler`：处理函数按注册顺序询问各插件的拖放处理者（`mimeTypes` 匹配），第一个返回 Markdown 的生效；都不处理时返回 `undefined`。

## 测试插件

`testdata/plugins/` 中每项能力一个（PL-2）：

| 目录 | 验证 |
| --- | --- |
| `cap-command` | 命令注册、快捷键、命令面板中显示来源 |
| `cap-panel` | 面板视图、侧边栏图标、视图操作回传 |
| `cap-window` | 外置窗口打开、同步、关闭后回到插件区 |
| `cap-status` | 底栏状态项；隐藏底栏后插件功能不受影响（UI-5） |
| `cap-dialog` | 对话框按钮、表单值、`busyButton` |
| `cap-settings` | 声明式设置项与设置页视图、变更通知 |
| `cap-storage` | `storage` 与 `secrets` 的隔离 |
| `cap-publish-copy` | 复制方式的发布目标：剪贴板内容与打开编辑页（PB-1） |
| `cap-crash` | 抛出异常、`activate` 失败 |
| `cap-hang` | 死循环：看门狗终止并通知，写作与自动保存不受影响（PL-4） |
| `cap-theme` | 主题变量覆盖主窗口与插件界面（PL-5） |
| `cap-editor` | 第二个编辑器插件，验证切换机制（ED-7） |

## 测试

- 以上测试插件的端到端用例。
- 停用插件后其全部界面消失（PL-3）。
- 插件 A 无法通过 `ctx` 读取插件 B 的 `storage` / `secrets`。
- 发布前当前文章已保存，发布内容与磁盘一致。
