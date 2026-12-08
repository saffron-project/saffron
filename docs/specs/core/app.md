# app Spec

模块：`main.go`、`internal/app` · 需求：SV-1、UI-6、NF-2、NF-5 · 架构：`docs/assets/architecture/modules.html` 图 3、图 7、图 8（修改模块边界、插件机制或数据流时必读） · 验证结论：`docs/architecture.md` §架构验证 SP-4、SP-5

## 职责

创建并装配全部服务，注册 Wails 绑定与资源路由，管理主窗口与外置插件窗口，处理启动与退出。

## 绑定

Wails v3 会注册服务上的**全部导出方法**，且方法签名必须可序列化。因此每个模块拆成两个类型：

- `xxx.Service`：内部实现，方法签名不受限（可以返回 `http.Handler`、接受 Go 回调），不注册给 Wails。
- `xxx.Binding`：注册给 Wails 的适配器，只包含各 Spec「接口」小节中标注为绑定的方法，逐一委托给 `Service`。

各 Spec 的接口签名即 `Binding` 上的签名。前端 `bridge` 的方法与之对应（`docs/specs/frontend/bridge.md`）。

## 配置目录

- `<os.UserConfigDir()>/Saffron/`；环境变量 `SAFFRON_CONFIG_DIR` 可覆盖，供测试与端到端测试使用。
- 内容见 `docs/architecture.md` §用户配置目录。日志写入 `logs/saffron.log`（`log/slog` 文本格式），超过 5 MB 轮转，保留 3 份。

## 启动

1. 单实例：使用 Wails 的单实例选项；再次启动时聚焦已有主窗口，不启动第二个进程（避免两个进程同时写同一文章与数据库）。
2. 打开 `store`；失败按 `docs/specs/core/store.md` §行为 处理。`OpenResult.Reset` 为 `true` 时把「数据库已损坏，设置与应用状态已重置」作为 `error` 级别 `Notice` 排队；`reason: "newer_version"` 是致命启动错误，提示「数据由更新版本的 Saffron 创建」并退出，不继续创建窗口。
3. 构造服务：`settings`、`appstate`、`plugin`（执行启动扫描）、`platform`、`workspace`、`document`、`history`、`netproxy`、`market`（清理暂存残留），注入依赖与应用版本号（§版本）（依赖方向见 `docs/architecture.md` §Go 核心模块）。
4. 注册资源路由：`/plugins/` → `plugin.Service.Handler()`，`/library/` → `workspace.Service.Handler()`；其余为前端构建产物。
5. 创建主窗口并加载 `/`。文章库的恢复由前端读取 `appstate` 后调用 `workspace.Open` 完成。
6. 启动耗时打点（NF-2）：进程启动、窗口创建、前端报告「文章可输入」（前端调用 `MarkReady`）三个时刻写入日志。

## 版本

- 应用版本号以根目录 `package.json` 的 `version` 为准，构建时由 Taskfile 与发布脚本经 `-ldflags "-X main.version=<版本>"` 注入；发布标签必须等于 `v<版本>`。未注入时为 `0.0.0-dev`。
- `app` 把版本号注入 `plugin`（内置插件版本与 `minAppVersion` 校验，MK-1）与 `market`（兼容判断，MK-4）。这是装配，不是运行期调用（`docs/architecture.md` §依赖约束）。

## 调试

- 启动参数 `--devtools` 在主窗口 WebView 就绪后打开开发者工具；macOS 上为独立 Web Inspector 窗口，需要 `private_mac_apis` tag，原生调用经 `platform`（`docs/specs/core/platform.md`）；Windows 与 Linux 直接使用 Wails 窗口 API。production 且未加 `devtools` tag 的构建中该参数无效。macOS 的私有 API 与构建限制见 `docs/develop.md` §技术选型。

## 接口（绑定）

```go
type WindowInfo struct {
    WindowID string `json:"windowId"`
    PluginID string `json:"pluginId"`
    ViewID   string `json:"viewId"`
}

func (a *AppBinding) OpenPluginWindow(pluginID, viewID, title string) (WindowInfo, error) // 已存在则聚焦并返回
func (a *AppBinding) ClosePluginWindow(windowID string) error
func (a *AppBinding) MinimiseMainWindow()
func (a *AppBinding) ToggleMaximiseMainWindow()
func (a *AppBinding) CloseMainWindow()
func (a *AppBinding) FlushDone()  // 前端完成退出前保存
func (a *AppBinding) MarkReady()  // 前端报告文章可输入
func (a *AppBinding) ConsumeNotices() []Notice // 取出并清除启动阶段排队的通知

type Notice struct {
    Level  string `json:"level"`  // "info" | "error"
    Title  string `json:"title"`
    Detail string `json:"detail,omitempty"`
}
```

## 事件

| 事件 | 载荷 | 时机 |
| --- | --- | --- |
| `app:flush` | `{}` | 主窗口即将关闭，要求前端立即保存 |
| `app:plugin-window-closed` | `WindowInfo` | 外置窗口被关闭（用户关闭或 `ClosePluginWindow`） |
| `app:notice` | `Notice` | 初始化后产生需要告知用户的警告；启动阶段的通知只排队，由前端订阅事件后用 `ConsumeNotices` 拉取，之后的通知只发事件 |

## 外置插件窗口（UI-6）

- 每个 `(pluginID, viewID)` 最多一个窗口；窗口 id 为 `<pluginID>/<viewID>`，地址为 `/?window=plugin&plugin=<id>&view=<viewId>&windowId=<windowId>`，前端据此只渲染该插件视图并知道自己所在的窗口（`docs/specs/frontend/shell.md` §外置窗口）。
- 默认尺寸 420 × 640，最小 320 × 400；位置与尺寸不保存。
- 视图树与用户操作在窗口之间通过 Wails 事件传递（`docs/specs/frontend/plugin-host.md` §视图），`app` 不解析其内容。

## 退出（SP-4）

Wails 的窗口关闭与应用退出钩子必须同步决策。窗口关闭路径使用窗口关闭事件钩子；macOS `Cmd+Q` 等应用退出路径使用 `ShouldQuit`。两者汇入同一个状态机：

1. 常态为 `running`。主窗口关闭事件或应用退出事件（如 macOS `Mod+Q`）到达时：若处于 `running`，一律取消本次关闭（`event.Cancel()` / `ShouldQuit` 返回 false），记录原始入口为 `window-close` 或 `application-quit`，进入 `flushing` 并发出 `app:flush`；若已处于 `flushing`，同样取消（真正的退出只由第 2 步触发）。
2. 进入 `flushing` 后启动 3 秒计时；前端调用 `FlushDone` 或计时到期（以先到者为准，重复到达忽略）时，先进入 `closing`，关闭全部外置窗口，再按记录的原始入口重新触发主窗口关闭或应用退出。处于 `closing` 时不再拦截这次程序化关闭 / 退出；重复的用户事件不再产生新的 `app:flush`。
3. 前端在 `app:flush` 后的行为见 `docs/specs/frontend/editor-host.md` §flush 与退出前保存。

SP-4 必须分别验证两条路径：点主窗口关闭按钮、macOS `Mod+Q`（Windows / Linux 的 `Alt+F4` 等同关闭按钮路径）。

## 顶栏（SP-5）

顶栏按平台实现：macOS 使用 hidden-inset 透明标题栏并保留红绿灯；Windows 使用 frameless + WebView2 composition hosting，前端按 Windows 样式绘制三个按钮，并用 `--wails-non-client-region` 获得原生 hit testing / Snap Layout 行为。按钮区域的 hit test 不会自动执行对应窗口动作；按钮点击分别调用 `MinimiseMainWindow`、`ToggleMaximiseMainWindow`、`CloseMainWindow`，关闭仍进入 §退出 的保存状态机。Linux 使用系统标题栏，前端顶栏位于其下且不绘制窗口控制按钮。

## 测试

- `SAFFRON_CONFIG_DIR` 生效，所有文件只写在该目录下（NF-5）。
- 同一 `(pluginID, viewID)` 重复打开只产生一个窗口；关闭时发出 `app:plugin-window-closed`。
- 退出状态机：首次关闭被取消并发出 `app:flush`；`FlushDone` 后真正退出；不调用时 3 秒后退出；`flushing` 中重复的关闭事件不产生第二次 `app:flush`（端到端测试，SV-1）。
